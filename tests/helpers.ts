import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/src/app.ts';
import { hashSecret } from '../server/src/auth.ts';
import { loadConfig, type Config } from '../server/src/config.ts';

export const PASSWORDS = ['Demo-First-2031', 'Demo-Second-2032', 'Demo-Third-2033'];
export const NAMES = ['测试甲', '测试乙', '测试丙'];
export const USERS = ['alpha', 'bravo', 'charlie'];

export async function boot(over: Partial<Config> = {}, mustChange = false) {
  const dir = mkdtempSync(join(tmpdir(), 'cabin-test-'));
  // 2031-03-03 是周一，中午 12 点（东八区）
  const clock = { t: Date.parse('2031-03-03T04:00:00Z') };
  const cfg = loadConfig({ dataDir: dir, port: 0, quiet: true, ...over });
  const app = createApp(cfg, () => clock.t);
  for (let i = 0; i < 3; i++) {
    app.db.run('INSERT INTO users(username,name,avatar,password_hash,must_change,created_at) VALUES(?,?,?,?,?,?)',
      USERS[i]!, NAMES[i]!, ['nimbus', 'ember', 'prism'][i]!, await hashSecret(PASSWORDS[i]!), mustChange ? 1 : 0, clock.t);
  }
  const port = await app.listen();
  const base = `http://127.0.0.1:${port}`;
  return {
    app, cfg, clock, base, dir,
    client: () => new Client(base),
    async login(i: number) {
      const c = new Client(base);
      const r = await c.post('/auth/login', { username: USERS[i], password: PASSWORDS[i] });
      if (r.status !== 200) throw new Error('登录失败 ' + JSON.stringify(r.data));
      return c;
    },
    async stop() {
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export class Client {
  base: string;
  cookie = '';
  csrf = '';
  constructor(base: string) {
    this.base = base;
  }
  async call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(this.base + '/api' + path, {
      method,
      headers: { ...(method !== 'GET' ? { 'content-type': 'application/json' } : {}), cookie: this.cookie, 'x-csrf': this.csrf, ...headers },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0]!;
    const data = (await res.json()) as any;
    if (data?.csrf) this.csrf = data.csrf;
    return { status: res.status, data, headers: res.headers, code: data?.error?.code as string | undefined };
  }
  get = (p: string, h?: Record<string, string>) => this.call('GET', p, undefined, h);
  post = (p: string, b?: unknown, h?: Record<string, string>) => this.call('POST', p, b, h);
  patch = (p: string, b?: unknown, h?: Record<string, string>) => this.call('PATCH', p, b, h);
  async ok(p: Promise<{ status: number; data: any }>) {
    const r = await p;
    if (r.status !== 200) throw new Error(`${r.status} ${JSON.stringify(r.data)}`);
    return r.data;
  }
  /** 建一个带两个里程碑的项目（默认支线） */
  ready(title: string, over: Record<string, unknown> = {}) {
    return this.ok(this.post('/projects', {
      title, kind: 'side', done_def: '终点', next_action: '第一步', milestones: [{ title: '阶段一' }, { title: '阶段二' }], ...over,
    }));
  }
}
