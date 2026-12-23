import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { _electron } from 'playwright-core';
import { demo } from '../demo.ts';

const exe = resolve(import.meta.dirname, '../../desktop/release/win-unpacked/Cabin Widget.exe');
const RUN = ['HKCU', 'Software', 'Microsoft', 'Windows', 'CurrentVersion', 'Run'].join(String.fromCharCode(92)), NAME = 'cabin.desktop.widget';
const entry = () => { const r = spawnSync('reg', ['query', RUN, '/v', NAME], { encoding: 'utf8' }); return r.status === 0 ? r.stdout : ''; };

test('打包后的程序：可启动、可连接，开机自启可开可关', { skip: !existsSync(exe) && '尚未打包' }, async (ctx) => {
  if (entry()) return ctx.skip('本机已安装桌面组件，避免改动现有的自启设置');
  const t = await demo(), dir = mkdtempSync(join(tmpdir(), 'cabin-packed-'));
  const app = await _electron.launch({ executablePath: exe, env: { ...process.env, CABIN_USER_DATA: dir } as any });
  try {
    const setup = await app.firstWindow();
    await setup.waitForSelector('#hotkey option', { state: 'attached' });
    assert.match(entry(), /Cabin Widget\.exe.*--autostart/, '默认开机自启');
    assert.equal(await app.evaluate(() => typeof (globalThis as any).__cabin), 'undefined', '安装包中没有测试入口');
    await setup.fill('#server', t.base);
    await setup.uncheck('#autostart');
    await setup.click('#ok');
    let ok = false;
    for (let i = 0; i < 80 && !ok; i++) { ok = app.windows().some((w) => w.url().endsWith('/widget')); await new Promise((r) => setTimeout(r, 100)); }
    assert.ok(ok, '打开了组件页面');
    assert.equal(entry(), '', '关闭后自启项已移除');
    const usage = () => app.evaluate(({ app: a }) => Math.round(a.getAppMetrics().reduce((n: number, m: any) => n + (m.memory.privateBytes ?? m.memory.workingSetSize), 0) / 1024));
    const w = app.windows().find((x) => x.url().endsWith('/widget'))!;
    await w.waitForSelector('.gate');
    const wide = await usage();
    await w.click('[aria-label=折叠]').catch(() => {});
    await new Promise((r) => setTimeout(r, 4000));
    console.log(`# 内存（私有字节）：展开约 ${wide} MB，折叠约 ${await usage()} MB`);
  } finally {
    await app.close().catch(() => {});
    if (entry()) spawnSync('reg', ['delete', RUN, '/v', NAME, '/f']);
    await t.stop();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
