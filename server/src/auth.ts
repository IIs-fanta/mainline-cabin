import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { ApiError } from './errors.ts';
import type { Config } from './config.ts';
import type { Db, Row } from './db.ts';

const N = 32768, R = 8, P = 1, MAXMEM = 64 * 1024 * 1024;

function derive(secret: string | Buffer, salt: Buffer): Promise<Buffer> {
  return new Promise((ok, no) =>
    scrypt(secret, salt, 32, { N, r: R, p: P, maxmem: MAXMEM }, (e, k) => (e ? no(e) : ok(k))),
  );
}
export async function hashSecret(secret: string | Buffer): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(secret, salt);
  return ['scrypt', N, R, P, salt.toString('base64url'), key.toString('base64url')].join('$');
}
const DUMMY = ['scrypt', N, R, P, randomBytes(16).toString('base64url'), randomBytes(32).toString('base64url')].join('$');
/** stored 为空时仍做一次等量计算，避免通过耗时判断账号是否存在 */
export async function verifySecret(secret: string | Buffer, stored: string | null | undefined): Promise<boolean> {
  const parts = (stored || DUMMY).split('$');
  const got = await derive(secret, Buffer.from(parts[4]!, 'base64url'));
  return timingSafeEqual(got, Buffer.from(parts[5]!, 'base64url')) && !!stored;
}

export const DAY = 86_400_000;
const SESSION_MAX = 30 * DAY;
const SESSION_IDLE = 14 * DAY;
export const PIN_MAX_FAILS = 10;
/** 第 5–9 次错误后的等待秒数；第 10 次直接退出登录 */
const PIN_BACKOFF = [30, 60, 120, 300, 600];

export interface Session {
  id: number;
  user_id: number;
  csrf: string;
  locked: number;
  client: string;
  last_active: number;
  user: Row;
}

export class Auth {
  db: Db;
  cfg: Config;
  now: () => number;
  constructor(db: Db, cfg: Config, now: () => number) {
    this.db = db;
    this.cfg = cfg;
    this.now = now;
  }

  tokenHash(token: string) {
    return createHmac('sha256', this.cfg.secret).update('session:' + token).digest('hex');
  }
  /** PIN 只有一百万种可能，因此先与服务器密钥混合：只拿到数据库文件无法离线穷举 */
  private pinInput(userId: number, pin: string) {
    return createHmac('sha256', this.cfg.secret).update(`pin:${userId}:${pin}`).digest();
  }

  create(userId: number, client: string, label: string) {
    const token = randomBytes(32).toString('base64url');
    const now = this.now();
    this.db.run(
      'INSERT INTO sessions(token_hash,user_id,csrf,client,label,created_at,last_active,expires_at) VALUES(?,?,?,?,?,?,?,?)',
      this.tokenHash(token), userId, randomBytes(24).toString('base64url'), client, label, now, now, now + SESSION_MAX,
    );
    this.db.run('DELETE FROM sessions WHERE expires_at < ? OR last_active < ?', now, now - SESSION_IDLE);
    return token;
  }

  /** active=true 表示由用户操作触发，会刷新闲置计时；后台刷新不算活动 */
  resolve(token: string | undefined, active: boolean): Session | null {
    if (!token) return null;
    const now = this.now();
    const s = this.db.get('SELECT * FROM sessions WHERE token_hash = ?', this.tokenHash(token));
    if (!s) return null;
    if (s.expires_at < now || s.last_active < now - SESSION_IDLE) {
      this.end(s.id);
      return null;
    }
    const user = this.db.get('SELECT * FROM users WHERE id = ?', s.user_id)!;
    if (!s.locked && now - s.last_active > user.auto_lock_min * 60_000) {
      this.db.run('UPDATE sessions SET locked = 1 WHERE id = ?', s.id);
      s.locked = 1;
    }
    if (active && !s.locked && now - s.last_active > 5_000) {
      this.db.run('UPDATE sessions SET last_active = ? WHERE id = ?', now, s.id);
      s.last_active = now;
    }
    return { ...(s as any), user };
  }

  end(sessionId: number) {
    this.db.run('DELETE FROM sessions WHERE id = ?', sessionId);
  }

  /* ---------- 限速：先记一次失败再校验，避免并发请求绕过计数 ---------- */

  private charge(key: string, free: number, capSec: number) {
    const now = this.now();
    const t = this.db.get('SELECT * FROM throttles WHERE key = ?', key);
    if (t && t.until > now) throw tooMany(t.until - now);
    const fails = t && t.updated_at > now - DAY ? t.fails + 1 : 1;
    const wait = fails >= free ? Math.min(capSec, 15 * 2 ** Math.min(fails - free, 10)) * 1000 : 0;
    this.db.run(
      'INSERT INTO throttles VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET fails=excluded.fails, until=excluded.until, updated_at=excluded.updated_at',
      key, fails, now + wait, now,
    );
  }
  private clear(...keys: string[]) {
    for (const k of keys) this.db.run('DELETE FROM throttles WHERE key = ?', k);
  }

  async login(username: string, password: string, ip: string): Promise<Row> {
    const kUser = 'user:' + username.toLowerCase(), kIp = 'ip:' + ip;
    this.db.tx(() => {
      this.charge(kIp, 10, 900);
      this.charge(kUser, 5, 60);
    });
    const user = this.db.get('SELECT * FROM users WHERE username = ?', username);
    if (!(await verifySecret(password, user?.password_hash))) throw new ApiError(401, 'bad_login', '账号或密码不正确');
    this.clear(kUser, kIp);
    return user!;
  }

  async confirmPassword(user: Row, password: string) {
    const k = 'confirm:' + user.id;
    this.charge(k, 5, 300);
    if (!(await verifySecret(password, user.password_hash))) throw new ApiError(403, 'bad_password', '当前密码不正确');
    this.clear(k);
  }

  async unlockWithPin(s: Session, pin: string) {
    const now = this.now();
    const row = this.db.get('SELECT pin_fails, pin_until FROM sessions WHERE id = ?', s.id)!;
    if (row.pin_until > now) throw tooMany(row.pin_until - now);
    const fails = row.pin_fails + 1;
    const wait = fails >= 5 ? (PIN_BACKOFF[fails - 5] ?? 600) * 1000 : 0;
    this.db.run('UPDATE sessions SET pin_fails = ?, pin_until = ? WHERE id = ?', fails, now + wait, s.id);
    if (await verifySecret(this.pinInput(s.user_id, pin), s.user.pin_hash)) return this.unlocked(s);
    if (fails >= PIN_MAX_FAILS) {
      this.end(s.id);
      throw new ApiError(401, 'anon', '错误次数过多，此设备已退出，请使用账号密码重新登录');
    }
    throw new ApiError(403, 'bad_pin', 'PIN 不正确', { left: PIN_MAX_FAILS - fails, retryIn: Math.ceil(wait / 1000) });
  }
  unlocked(s: Session) {
    this.db.run('UPDATE sessions SET locked = 0, pin_fails = 0, pin_until = 0, last_active = ? WHERE id = ?', this.now(), s.id);
  }
  lock(s: Session) {
    this.db.run('UPDATE sessions SET locked = 1 WHERE id = ?', s.id);
  }

  async setPin(user: Row, pin: string) {
    this.db.run('UPDATE users SET pin_hash = ? WHERE id = ?', await hashSecret(this.pinInput(user.id, pin)), user.id);
  }
  async setPassword(user: Row, next: string, keepSession?: number) {
    const h = await hashSecret(next);
    this.db.tx(() => {
      this.db.run('UPDATE users SET password_hash = ?, must_change = 0 WHERE id = ?', h, user.id);
      this.db.run('DELETE FROM sessions WHERE user_id = ? AND id <> ?', user.id, keepSession ?? 0);
    });
  }
}

function tooMany(ms: number) {
  const s = Math.ceil(ms / 1000);
  return new ApiError(429, 'slow_down', `尝试过于频繁，请 ${s < 90 ? s + ' 秒' : Math.ceil(s / 60) + ' 分钟'}后再试`, { retryIn: s });
}

export function checkPin(pin: unknown): string {
  if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) throw new ApiError(400, 'invalid', 'PIN 需要是六位数字');
  if (new Set(pin).size === 1 || '01234567890'.includes(pin) || '09876543210'.includes(pin)) {
    throw new ApiError(400, 'invalid', '这个 PIN 太容易被猜到，请避免连号或重复数字');
  }
  return pin;
}
export function checkPassword(pw: unknown, user: Row): string {
  if (typeof pw !== 'string' || pw.length < 10 || pw.length > 200) throw new ApiError(400, 'invalid', '密码至少需要 10 个字符');
  if (new Set(pw).size < 5 || pw.toLowerCase().includes(String(user.username).toLowerCase())) {
    throw new ApiError(400, 'invalid', '密码过于简单，请避免重复字符或包含账号名');
  }
  return pw;
}
