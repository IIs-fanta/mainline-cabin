// 使用虚构数据的本地预览：node tests/demo.ts（账号见 tests/helpers.ts，PIN 均为 493027）
import { boot, PASSWORDS, USERS } from './helpers.ts';
import { seedDemo } from '../server/src/seed.ts';

export async function demo(port = 0) {
  const t = await boot({ port });
  t.clock.t = Date.now();
  const timer = setInterval(() => { t.clock.t = Date.now(); }, 500);
  timer.unref();
  seedDemo(t.app.db, t.cfg);
  for (let i = 0; i < 3; i++) {
    const c = await t.login(i);
    await c.ok(c.post('/me/pin', { pin: '493027', password: PASSWORDS[i] }));
    await c.post('/auth/logout');
  }
  return t;
}
if (process.argv[1]?.endsWith('demo.ts')) {
  const t = await demo(8899);
  console.log(`${t.base}  账号 ${USERS.join(' / ')}`);
}
