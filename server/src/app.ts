import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { gzipSync } from 'node:zlib';
import { timingSafeEqual } from 'node:crypto';
import { ApiError, bad, id, int, oneOf, str } from './errors.ts';
import { Auth, PIN_MAX_FAILS, checkPassword, checkPin, type Session } from './auth.ts';
import { AVATARS, Cabin } from './core.ts';
import { Db } from './db.ts';
import type { Config } from './config.ts';

interface Ctx {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  params: string[];
  body: Record<string, unknown>;
  ip: string;
  s: Session;
  uid: number;
}
type Handler = (c: Ctx) => unknown;
/** open: 无需登录；locked: 锁定时也可用；onboarding: 首次改密前可用；ready: 完整权限 */
type Level = 'open' | 'locked' | 'onboarding' | 'ready';
interface Route { method: string; re: RegExp; level: Level; quiet: boolean; fn: Handler }

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json; charset=utf-8', '.json': 'application/json',
};
const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:", "font-src 'self'", "connect-src 'self'",
  "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'", "manifest-src 'self'", "worker-src 'self'",
].join('; ');

export function createApp(cfg: Config, now: () => number = Date.now) {
  const db = new Db(cfg.dbFile);
  const auth = new Auth(db, cfg, now);
  const cabin = new Cabin(db, cfg, now);
  const cookieName = cfg.production ? '__Host-cabin' : 'cabin';
  const files = loadStatic(cfg.webDir);
  const routes: Route[] = [];

  /* ================= 实时通知：只告诉客户端「有变化」，不携带内容 ================= */
  const streams = new Set<{ res: ServerResponse; token: string; sid: number; uid: number }>();
  const closeStream = (st: { res: ServerResponse }, event: string) => {
    st.res.write(`event: ${event}\ndata: {}\n\n`);
    st.res.end();
    streams.delete(st as any);
  };
  const checkStreams = () => {
    for (const st of streams) {
      const s = auth.resolve(st.token, false);
      if (!s) closeStream(st, 'anon');
      else if (s.locked) closeStream(st, 'locked');
      else st.res.write(': keep\n\n');
    }
  };
  const heartbeat = setInterval(checkStreams, 20_000);
  heartbeat.unref();
  const broadcast = () => {
    for (const st of streams) st.res.write('event: change\ndata: {}\n\n');
  };

  /* ================= 路由 ================= */
  const on = (method: string, path: string, level: Level, fn: Handler, quiet = false) =>
    routes.push({ method, level, quiet, fn, re: new RegExp('^/api' + path.replace(/:id/g, '(\\d{1,12})') + '$') });
  const pid = (c: Ctx) => id(c.params[0]);

  const setCookie = (c: Ctx, token: string | null) =>
    c.res.setHeader('Set-Cookie', `${cookieName}=${token ?? ''}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${token ? 30 * 86400 : 0}${cfg.production ? '; Secure' : ''}`);
  const stateOf = (s: Session | null) => {
    if (!s) return { state: 'anon' };
    if (s.locked) {
      const row = db.get('SELECT pin_fails, pin_until FROM sessions WHERE id = ?', s.id)!;
      return { state: 'locked', csrf: s.csrf, pin: !!s.user.pin_hash, left: PIN_MAX_FAILS - row.pin_fails, retry_in: Math.max(0, Math.ceil((row.pin_until - now()) / 1000)) };
    }
    if (s.user.must_change) return { state: 'onboarding', csrf: s.csrf, name: s.user.name };
    return { state: 'ready', csrf: s.csrf, auto_lock_min: s.user.auto_lock_min, has_pin: !!s.user.pin_hash };
  };

  on('GET', '/health', 'open', () => ({ ok: !!db.get('SELECT 1 x') }));
  on('GET', '/auth/state', 'open', (c) => stateOf(auth.resolve(readCookie(c.req, cookieName), false)));
  on('POST', '/auth/login', 'open', async (c) => {
    const username = str(c.body, 'username', '账号', { min: 1, max: 60 });
    const password = typeof c.body.password === 'string' ? c.body.password.slice(0, 200) : '';
    const client = c.body.client === 'widget' ? 'widget' : 'web';
    const user = await auth.login(username, password, c.ip);
    const old = auth.resolve(readCookie(c.req, cookieName), false);
    if (old) auth.end(old.id);
    const token = auth.create(user.id, client, deviceLabel(c.req.headers['user-agent'] ?? '', client));
    setCookie(c, token);
    return stateOf(auth.resolve(token, true));
  });
  on('POST', '/auth/unlock', 'locked', async (c) => {
    if (typeof c.body.pin === 'string') {
      if (!/^\d{6}$/.test(c.body.pin)) throw bad('PIN 需要是六位数字');
      if (!c.s.user.pin_hash) throw new ApiError(409, 'no_pin', '尚未设置 PIN，请使用账号密码解锁');
      try {
        await auth.unlockWithPin(c.s, c.body.pin);
      } catch (e) {
        if (e instanceof ApiError && e.code === 'anon') setCookie(c, null);
        throw e;
      }
    } else {
      await auth.confirmPassword(c.s.user, String(c.body.password ?? ''));
      auth.unlocked(c.s);
    }
    return stateOf(auth.resolve(readCookie(c.req, cookieName), true));
  });
  on('POST', '/auth/lock', 'locked', (c) => {
    auth.lock(c.s);
    checkStreams();
    return stateOf(auth.resolve(readCookie(c.req, cookieName), false));
  });
  on('POST', '/auth/logout', 'locked', (c) => {
    auth.end(c.s.id);
    setCookie(c, null);
    checkStreams();
    return { state: 'anon' };
  });

  on('POST', '/me/password', 'onboarding', async (c) => {
    const next = checkPassword(c.body.next, c.s.user);
    await auth.confirmPassword(c.s.user, String(c.body.current ?? ''));
    if (next === c.body.current) throw bad('新密码不能与当前密码相同');
    await auth.setPassword(c.s.user, next, c.s.id);
    checkStreams();
    return stateOf(auth.resolve(readCookie(c.req, cookieName), true));
  });
  on('POST', '/me/pin', 'ready', async (c) => {
    const pin = checkPin(c.body.pin);
    await auth.confirmPassword(c.s.user, String(c.body.password ?? ''));
    await auth.setPin(c.s.user, pin);
    return { ok: true };
  });
  on('PATCH', '/me', 'ready', (c) => {
    if ('avatar' in c.body) db.run('UPDATE users SET avatar = ? WHERE id = ?', oneOf(c.body, 'avatar', '头像', AVATARS), c.uid);
    if ('auto_lock_min' in c.body) db.run('UPDATE users SET auto_lock_min = ? WHERE id = ?', int(c.body, 'auto_lock_min', '自动锁定时间', 1, 120), c.uid);
    return { ok: true };
  });
  on('GET', '/me/sessions', 'ready', (c) =>
    db.all('SELECT id, client, label, created_at, last_active, locked FROM sessions WHERE user_id = ? ORDER BY last_active DESC', c.uid).map((s) => ({ ...s, current: s.id === c.s.id })));
  on('DELETE', '/me/sessions/:id', 'ready', (c) => {
    const r = db.run('DELETE FROM sessions WHERE id = ? AND user_id = ?', pid(c), c.uid);
    if (!r.changes) throw new ApiError(404, 'not_found', '这台设备已经退出');
    checkStreams();
    return { ok: true };
  });

  on('GET', '/me/ping', 'ready', () => ({ ok: true }));
  on('GET', '/overview', 'ready', (c) => cabin.overview(c.uid));

  on('POST', '/projects', 'ready', (c) => cabin.createProject(c.body, c.uid));
  on('GET', '/projects/:id', 'ready', (c) => cabin.projectDetail(pid(c)));
  on('GET', '/projects/:id/map', 'ready', (c) => cabin.projectMap(pid(c)));
  on('PUT', '/projects/:id/map', 'ready', (c) => cabin.saveMap(pid(c), c.body, c.uid));
  on('PATCH', '/projects/:id', 'ready', (c) => cabin.updateProject(pid(c), c.body, c.uid));
  on('POST', '/projects/:id/promote', 'ready', (c) => cabin.promote(pid(c), c.body, c.uid));
  on('POST', '/projects/:id/demote', 'ready', (c) => cabin.demote(pid(c), c.body, c.uid));
  on('POST', '/projects/:id/focus', 'ready', (c) => cabin.focus(pid(c), c.uid));
  on('POST', '/projects/:id/complete', 'ready', (c) => cabin.complete(pid(c), c.body, c.uid));
  on('POST', '/projects/:id/drop', 'ready', (c) => cabin.drop(pid(c), c.body, c.uid));
  on('POST', '/projects/:id/reopen', 'ready', (c) => cabin.reopen(pid(c), c.body, c.uid));
  on('POST', '/projects/:id/milestones', 'ready', (c) => cabin.addMilestone(pid(c), c.body, c.uid));
  on('PATCH', '/milestones/:id', 'ready', (c) => cabin.updateMilestone(pid(c), c.body, c.uid));
  on('POST', '/milestones/:id/cancel', 'ready', (c) => cabin.cancelMilestone(pid(c), c.uid));
  on('POST', '/milestones/:id/move', 'ready', (c) => cabin.moveMilestone(pid(c), c.body));
  on('GET', '/activity', 'ready', (c) => cabin.activity(c.url.searchParams.has('before') ? id(c.url.searchParams.get('before')) : undefined));

  on('GET', '/notes', 'ready', () => cabin.notes());
  on('POST', '/notes', 'ready', (c) => cabin.createNote(c.body, c.uid));
  on('PATCH', '/notes/:id', 'ready', (c) => cabin.updateNote(pid(c), c.body, c.uid));
  on('DELETE', '/notes/:id', 'ready', (c) => cabin.deleteNote(pid(c), c.uid));

  on('GET', '/ideas', 'ready', (c) => cabin.ideas(c.uid));
  on('POST', '/ideas', 'ready', (c) => cabin.createIdea(c.body, c.uid));
  on('GET', '/ideas/:id', 'ready', (c) => cabin.ideaDetail(pid(c), c.uid));
  on('PATCH', '/ideas/:id', 'ready', (c) => cabin.updateIdea(pid(c), c.body, c.uid));
  on('POST', '/ideas/:id/fav', 'ready', (c) => cabin.favIdea(pid(c), c.body, c.uid), true);
  on('POST', '/ideas/:id/archive', 'ready', (c) => cabin.archiveIdea(pid(c), c.body, c.uid));
  on('POST', '/ideas/:id/promote', 'ready', (c) => cabin.promoteIdea(pid(c), c.uid));

  on('GET', '/messages', 'ready', (c) => {
    const q = c.url.searchParams, scope = q.get('scope') ?? 'all';
    if (!['all', 'board', 'project', 'idea'].includes(scope)) throw bad('留言位置不正确');
    const refId = scope === 'project' || scope === 'idea' ? id(q.get('id')) : undefined;
    return cabin.messages({ scope, refId, before: q.has('before') ? id(q.get('before')) : undefined });
  });
  on('POST', '/messages', 'ready', (c) => cabin.post(c.body, c.uid));
  on('PATCH', '/messages/:id', 'ready', (c) => cabin.editMessage(pid(c), c.body, c.uid));
  on('GET', '/messages/:id/history', 'ready', (c) => cabin.messageHistory(pid(c)));
  on('POST', '/messages/:id/pin', 'ready', (c) => cabin.pin(pid(c), c.body, c.uid));
  on('POST', '/messages/read', 'ready', (c) => cabin.markRead(c.body, c.uid), true);

  /* ================= 请求处理 ================= */
  const allowedHost = cfg.publicOrigin ? new URL(cfg.publicOrigin).host : null;

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://local');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (cfg.production) res.setHeader('Strict-Transport-Security', 'max-age=31536000');

    if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, url.pathname);
    res.setHeader('Cache-Control', 'no-store');
    if (cfg.production && url.pathname !== '/api/health' && req.headers.host !== allowedHost) throw new ApiError(421, 'bad_host', '访问地址不正确');

    const passive = req.headers['x-passive'] === '1';
    const ip = clientIp(req, cfg.trustProxy);
    if (req.method === 'GET' && url.pathname === '/api/stream') return openStream(req, res);

    let known = false;
    for (const r of routes) {
      const m = r.re.exec(url.pathname);
      if (!m) continue;
      known = true;
      if (r.method !== req.method) continue;

      const write = req.method !== 'GET';
      if (write) assertOrigin(req);
      let s: Session | null = null;
      if (r.level !== 'open') {
        s = auth.resolve(readCookie(req, cookieName), !passive);
        if (!s) throw new ApiError(401, 'anon', '登录已失效，请重新登录');
        if (write && !safeEqual(String(req.headers['x-csrf'] ?? ''), s.csrf)) throw new ApiError(403, 'csrf', '页面已过期，请刷新后重试');
        if (r.level !== 'locked' && s.locked) throw new ApiError(423, 'locked', '已锁定，请先解锁');
        if (r.level === 'ready' && s.user.must_change) throw new ApiError(403, 'onboarding', '请先设置自己的密码');
      }
      const body = write ? await readBody(req) : {};
      const c: Ctx = { req, res, url, params: m.slice(1), body, ip, s: s!, uid: s?.user_id ?? 0 };

      const key = req.headers['idempotency-key'];
      let out: unknown;
      if (req.method === 'POST' && r.level === 'ready' && typeof key === 'string' && !url.pathname.startsWith('/api/me/')) {
        if (!/^[\w-]{8,64}$/.test(key)) throw bad('请求标识不正确');
        // 与业务写入同一事务：网络重试或重复点击只会生效一次
        out = db.tx(() => {
          const prev = db.get('SELECT * FROM idempotency WHERE user_id = ? AND key = ?', c.uid, key);
          if (prev) {
            if (prev.route !== url.pathname) throw bad('请求标识被重复使用');
            return JSON.parse(prev.response);
          }
          const v = r.fn(c);
          db.run('INSERT INTO idempotency VALUES(?,?,?,?,?)', key, c.uid, url.pathname, JSON.stringify(v), now());
          db.run('DELETE FROM idempotency WHERE created_at < ?', now() - 86_400_000);
          return v;
        });
      } else out = await r.fn(c);
      send(res, 200, out);
      if (write && r.level === 'ready' && !r.quiet) broadcast();
      return;
    }
    throw known ? new ApiError(405, 'method', '不支持的操作') : new ApiError(404, 'not_found', '接口不存在');
  }

  function openStream(req: IncomingMessage, res: ServerResponse) {
    const token = readCookie(req, cookieName);
    const s = auth.resolve(token, false);
    if (!s) throw new ApiError(401, 'anon', '请先登录');
    if (s.locked || s.user.must_change) throw new ApiError(423, 'locked', '已锁定');
    const mine = [...streams].filter((x) => x.uid === s.user_id);
    if (mine.length >= 12) closeStream(mine[0]!, 'bye');
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
    res.write('retry: 4000\n\n');
    const st = { res, token: token!, sid: s.id, uid: s.user_id };
    streams.add(st);
    req.on('close', () => streams.delete(st));
  }

  function assertOrigin(req: IncomingMessage) {
    if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) throw new ApiError(415, 'type', '请求格式不正确');
    const site = req.headers['sec-fetch-site'];
    if (site && site !== 'same-origin' && site !== 'none') throw new ApiError(403, 'origin', '来源不受信任');
    const origin = req.headers.origin;
    if (!origin) return;
    if (origin === cfg.publicOrigin) return;
    if (!cfg.production && URL.canParse(origin) && new URL(origin).host === req.headers.host) return;
    throw new ApiError(403, 'origin', '来源不受信任');
  }

  function serveStatic(req: IncomingMessage, res: ServerResponse, path: string) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: { code: 'method', message: '不支持的操作' } });
    // 页面外壳不含任何业务数据；所有内容都来自需要登录的接口
    const f = files.get(path) ?? (extname(path) ? undefined : files.get('/index.html'));
    if (!f) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return void res.end('未找到');
    }
    const immutable = path.startsWith('/assets/');
    res.setHeader('Content-Type', f.type);
    res.setHeader('Content-Security-Policy', CSP);
    res.setHeader('Cache-Control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache');
    const gz = f.gz && String(req.headers['accept-encoding'] ?? '').includes('gzip');
    if (f.gz) res.setHeader('Vary', 'Accept-Encoding');
    if (gz) res.setHeader('Content-Encoding', 'gzip');
    const data = gz ? f.gz! : f.raw;
    res.writeHead(200, { 'Content-Length': data.length });
    res.end(req.method === 'HEAD' ? undefined : data);
  }

  const server = createServer(async (req, res) => {
    const t0 = performance.now();
    try {
      await handle(req, res);
    } catch (e) {
      if (e instanceof ApiError) send(res, e.status, { error: { code: e.code, message: e.message, ...e.extra } });
      else {
        console.error('[错误]', req.method, safePath(req.url), e instanceof Error ? e.stack : e);
        send(res, 500, { error: { code: 'internal', message: '服务器出错了，内容没有保存，请稍后重试' } });
      }
    }
    // 日志只含方法、路径、状态与耗时：不记录查询参数、正文、Cookie 或账号
    if (!cfg.quiet && req.url?.startsWith('/api/') && req.url !== '/api/health') console.log(req.method, safePath(req.url), res.statusCode, Math.round(performance.now() - t0) + 'ms');
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;

  return {
    server, db, auth, cabin,
    listen: () => new Promise<number>((ok, no) => {
      server.once('error', no);
      server.listen(cfg.port, cfg.host, () => ok((server.address() as any).port));
    }),
    close: async () => {
      clearInterval(heartbeat);
      for (const st of streams) st.res.end();
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
      db.close();
    },
  };
}

function send(res: ServerResponse, status: number, data: unknown) {
  if (res.headersSent) return void res.end();
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data ?? null));
}
const safePath = (u = '') => u.split('?')[0];

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
function readCookie(req: IncomingMessage, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim() || undefined;
  }
}
/** 反向代理会把真实来源追加在 X-Forwarded-For 末尾，前面的部分可以被伪造 */
function clientIp(req: IncomingMessage, trustProxy: boolean) {
  const fwd = trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1)?.trim() : '';
  return fwd || req.socket.remoteAddress || 'unknown';
}
function deviceLabel(ua: string, client: string) {
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '未知系统';
  if (client === 'widget') return `桌面组件 · ${os}`;
  const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '浏览器';
  return `${br} · ${os}`;
}
async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const ch of req) {
    size += ch.length;
    if (size > 256 * 1024) throw new ApiError(413, 'too_large', '内容过长');
    chunks.push(ch as Buffer);
  }
  if (!size) return {};
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  } catch { /* 统一按格式错误处理 */ }
  throw bad('请求内容格式不正确');
}

interface StaticFile { raw: Buffer; gz?: Buffer; type: string }
/** 启动时一次性载入构建产物；只响应这份清单中的路径，不存在目录穿越 */
function loadStatic(dir: string) {
  const map = new Map<string, StaticFile>();
  if (!existsSync(dir)) return map;
  for (const e of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const full = join(e.parentPath, e.name), ext = extname(e.name), raw = readFileSync(full);
    const text = ['.html', '.js', '.css', '.svg', '.webmanifest'].includes(ext);
    map.set('/' + relative(dir, full).replaceAll('\\', '/'), { raw, gz: text && raw.length > 800 ? gzipSync(raw) : undefined, type: MIME[ext] ?? 'application/octet-stream' });
  }
  const index = map.get('/index.html');
  if (index) map.set('/', index);
  return map;
}
