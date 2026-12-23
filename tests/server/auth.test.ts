import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { Client, PASSWORDS, USERS, boot } from '../helpers.ts';

describe('认证、PIN 与权限', () => {
  let t: Awaited<ReturnType<typeof boot>>;
  before(async () => { t = await boot(); });
  after(() => t.stop());

  test('未登录时，除健康检查与登录外所有接口都拒绝访问', async () => {
    const c = t.client();
    for (const p of ['/overview', '/projects/1', '/projects/1/map', '/ideas', '/ideas/1', '/messages', '/messages/1/history', '/notes', '/activity', '/me/sessions', '/stream']) {
      const r = await c.get(p);
      assert.equal(r.status, 401, p);
    }
    for (const p of ['/projects', '/ideas', '/messages', '/notes', '/projects/1/promote', '/projects/1/demote', '/me/pin', '/me/password', '/auth/unlock']) {
      assert.equal((await c.post(p, {})).status, 401, p);
    }
    for (const p of ['/register', '/auth/register', '/users']) assert.equal((await c.post(p, {})).status, 404, '不存在注册入口');
    assert.deepEqual((await c.get('/auth/state')).data, { state: 'anon' });
  });

  test('错误密码与不存在的账号返回相同信息，连续失败后限速', async () => {
    const c = t.client();
    const a = await c.post('/auth/login', { username: USERS[2], password: 'wrong' });
    const b = await c.post('/auth/login', { username: 'nobody', password: 'wrong' });
    assert.equal(a.status, 401);
    assert.deepEqual(a.data, b.data);
    for (let i = 0; i < 4; i++) await c.post('/auth/login', { username: USERS[2], password: 'wrong' });
    const blocked = await c.post('/auth/login', { username: USERS[2], password: PASSWORDS[2] });
    assert.equal(blocked.status, 429, '限速期间正确密码也不放行');
    t.clock.t += 61_000;
    assert.equal((await c.post('/auth/login', { username: USERS[2], password: PASSWORDS[2] })).status, 200);
  });

  test('会话 Cookie 不可被脚本读取，数据库不保存明文凭据', async () => {
    const c = t.client();
    const r = await c.post('/auth/login', { username: USERS[0], password: PASSWORDS[0] });
    const raw = r.headers.get('set-cookie')!;
    assert.match(raw, /HttpOnly/);
    assert.match(raw, /SameSite=Strict/);
    await c.ok(c.post('/me/pin', { pin: '493027', password: PASSWORDS[0] }));
    const dump = JSON.stringify([t.app.db.all('SELECT * FROM users'), t.app.db.all('SELECT * FROM sessions')]);
    assert.ok(!dump.includes(PASSWORDS[0]!) && !dump.includes('493027') && !dump.includes(c.cookie.split('=')[1]!));
  });

  test('缺少 CSRF 令牌、跨站来源或非 JSON 请求都会被拒绝', async () => {
    const c = await t.login(0);
    assert.equal((await c.post('/ideas', { title: '测试灵感' }, { 'x-csrf': 'x' })).code, 'csrf');
    assert.equal((await c.post('/ideas', { title: '测试灵感' }, { origin: 'https://evil.example' })).code, 'origin');
    assert.equal((await c.post('/ideas', { title: '测试灵感' }, { 'sec-fetch-site': 'cross-site' })).code, 'origin');
    assert.equal((await c.post('/ideas', { title: '测试灵感' }, { 'content-type': 'text/plain' })).status, 415);
    assert.equal((await c.get('/ideas')).data.length, 0);
  });

  test('锁定后服务器拒绝给出任何数据，状态接口不透露身份', async () => {
    const c = await t.login(0);
    await c.ok(c.post('/auth/lock'));
    assert.equal((await c.get('/overview')).status, 423);
    assert.equal((await c.get('/ideas')).status, 423);
    assert.equal((await c.post('/ideas', { title: '测试灵感' })).status, 423);
    const s = (await c.get('/auth/state')).data;
    assert.deepEqual(Object.keys(s).sort(), ['csrf', 'left', 'pin', 'retry_in', 'state']);
    assert.equal((await c.post('/auth/unlock', { pin: '493027' })).data.state, 'ready');
    assert.equal((await c.get('/overview')).status, 200);
  });

  test('PIN 只在本人会话有效；弱 PIN 被拒；修改需要账号密码', async () => {
    const a = await t.login(0), b = await t.login(1);
    for (const pin of ['111111', '123456', '987654', '12345', 'abcdef']) assert.equal((await b.post('/me/pin', { pin, password: PASSWORDS[1] })).status, 400, pin);
    assert.equal((await b.post('/me/pin', { pin: '271940', password: PASSWORDS[0] })).code, 'bad_password');
    await b.ok(b.post('/me/pin', { pin: '271940', password: PASSWORDS[1] }));
    await a.post('/auth/lock');
    assert.equal((await a.post('/auth/unlock', { pin: '271940' })).code, 'bad_pin', '不能用别人的 PIN');
    assert.equal((await a.post('/auth/unlock', { pin: '493027' })).status, 200);
    assert.equal((await t.client().post('/auth/unlock', { pin: '493027' })).status, 401, 'PIN 不能代替登录');
  });

  test('PIN 连续错误触发等待，累计十次后退出登录', async () => {
    const c = await t.login(0);
    await c.post('/auth/lock');
    for (let i = 1; i <= 5; i++) assert.equal((await c.post('/auth/unlock', { pin: '000001' })).status, 403);
    assert.equal((await c.post('/auth/unlock', { pin: '493027' })).status, 429, '等待期间正确 PIN 也不放行');
    let last;
    for (let i = 6; i <= 10; i++) {
      t.clock.t += 601_000;
      last = await c.post('/auth/unlock', { pin: '000001' });
    }
    assert.equal(last!.code, 'anon');
    t.clock.t += 601_000;
    assert.equal((await c.post('/auth/unlock', { pin: '493027' })).status, 401);
  });

  test('并发猜测 PIN 不能绕过次数限制', async () => {
    const c = await t.login(0);
    await c.post('/auth/lock');
    const rs = await Promise.all(Array.from({ length: 20 }, () => c.post('/auth/unlock', { pin: '000001' })));
    assert.equal(rs.filter((r) => r.status === 403).length, 5);
    assert.equal(rs.filter((r) => r.status === 429).length, 15);
  });

  test('闲置后由服务器自动锁定，后台刷新不会延长解锁时间', async () => {
    const c = await t.login(1);
    for (let i = 0; i < 4; i++) {
      t.clock.t += 4 * 60_000;
      const r = await c.get('/overview', { 'x-passive': '1' });
      assert.equal(r.status, i < 3 ? 200 : 423, `第 ${(i + 1) * 4} 分钟`);
    }
    assert.equal((await c.get('/auth/state')).data.state, 'locked');
  });

  test('只能管理自己的设备；修改密码会让其他设备退出', async () => {
    const a = await t.login(0), a2 = await t.login(0), b = await t.login(1);
    const bs = (await b.get('/me/sessions')).data;
    const target = bs.find((s: any) => s.current).id;
    assert.equal((await a.call('DELETE', `/me/sessions/${target}`)).status, 404);
    assert.equal((await b.get('/overview')).status, 200);
    const next = 'Renewed-Access-88';
    await a.ok(a.post('/me/password', { current: PASSWORDS[0], next }));
    assert.equal((await a.get('/overview')).status, 200);
    assert.equal((await a2.get('/overview')).status, 401);
    await a.ok(a.post('/me/password', { current: next, next: PASSWORDS[0] }));
  });

  test('只能修改自己的头像，且只能从预设库选择', async () => {
    const a = await t.login(0);
    assert.equal((await a.patch('/me', { avatar: 'https://x/y.png' })).status, 400);
    await a.ok(a.patch('/me', { avatar: 'tide', id: 2 }));
    const users = (await a.get('/overview')).data.users;
    assert.equal(users[0].avatar, 'tide');
    assert.equal(users[1].avatar, 'ember');
  });

  test('锁定时立即断开实时通道', async () => {
    const c = await t.login(2);
    const res = await fetch(t.base + '/api/stream', { headers: { cookie: c.cookie } });
    const reader = res.body!.getReader();
    await c.post('/auth/lock');
    let text = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      text += new TextDecoder().decode(value);
    }
    assert.match(text, /event: locked/);
  });
});

test('首次登录必须先修改初始密码', async () => {
  const t = await boot({}, true);
  try {
    const c = await t.login(0);
    assert.equal((await c.get('/auth/state')).data.state, 'onboarding');
    assert.equal((await c.get('/overview')).code, 'onboarding');
    assert.equal((await c.post('/me/password', { current: PASSWORDS[0], next: 'short' })).status, 400);
    assert.equal((await c.post('/me/password', { current: PASSWORDS[0], next: 'Fresh-Start-77' })).data.state, 'ready');
    assert.equal((await c.get('/overview')).status, 200);
  } finally {
    await t.stop();
  }
});

test('生产模式：强制 HTTPS 来源、安全 Cookie 与域名校验', async () => {
  await assert.rejects(boot({ production: true, publicOrigin: 'http://cabin.example' }), /https/);
  const t = await boot({ production: true, publicOrigin: 'https://cabin.example', trustProxy: true });
  try {
    const c = new Client(t.base);
    assert.equal((await c.get('/auth/state')).code, 'bad_host');
    // fetch 不允许自定义 Host，用底层请求验证
    const { request } = await import('node:http');
    const r = await new Promise<any>((ok, no) => {
      const q = request(t.base + '/api/auth/login', { method: 'POST', headers: { host: 'cabin.example', origin: 'https://cabin.example', 'content-type': 'application/json' } }, (res) => { res.resume(); ok(res); });
      q.on('error', no);
      q.end(JSON.stringify({ username: USERS[0], password: PASSWORDS[0] }));
    });
    assert.equal(r.statusCode, 200);
    assert.match(r.headers['set-cookie'][0], /^__Host-cabin=.*Path=\/; HttpOnly; SameSite=Strict.*Secure$/);
    assert.ok(r.headers['strict-transport-security']);
  } finally {
    await t.stop();
  }
});
