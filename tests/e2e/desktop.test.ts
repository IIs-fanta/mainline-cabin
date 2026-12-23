import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { type ElectronApplication, type Page, _electron } from 'playwright-core';
import { PASSWORDS, USERS } from '../helpers.ts';
import { demo } from '../demo.ts';

const root = resolve(import.meta.dirname, '../..');
const SECRETS = ['潮汐天气台', '旧书标签机', '阳台浇水盒', '测试甲', '更换漏水的二号水泵接头'];

describe('Windows 桌面组件', { skip: process.platform !== 'win32' }, () => {
  let t: Awaited<ReturnType<typeof demo>>, app: ElectronApplication, dir: string;
  const state = () => app.evaluate(() => (globalThis as any).__cabin.state());
  const urls = () => app.windows().map((w) => w.url());
  const until = async (f: () => Promise<boolean> | boolean, what: string) => {
    for (let i = 0; i < 80; i++) { if (await f()) return; await new Promise((r) => setTimeout(r, 100)); }
    assert.fail('等待超时：' + what);
  };
  const win = async (part: string): Promise<Page> => {
    let w: Page | undefined;
    await until(() => !!(w = app.windows().find((x) => x.url().includes(part))), part);
    return w!;
  };
  const start = () => _electron.launch({ executablePath: join(root, 'desktop/node_modules/electron/dist/electron.exe'), args: [join(root, 'desktop')], env: { ...process.env, CABIN_USER_DATA: dir } as any });
  const locked = () => t.app.db.get("SELECT locked FROM sessions WHERE client = 'widget'")?.locked;
  const expand = async () => { await (await win('orb.html')).click('#orb'); return win('/widget'); };
  const unlock = async (p: Page) => { await p.waitForSelector('.pin-keys'); for (const k of '493027') await p.click(`.pin-keys button:text-is("${k}")`); await p.waitForSelector('.w-proj'); };

  before(async () => { t = await demo(); dir = mkdtempSync(join(tmpdir(), 'cabin-widget-')); app = await start(); });
  after(async () => { await app?.close().catch(() => {}); await t.stop(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

  test('首次启动填写地址：拒绝不安全的网址，连接成功后进入登录', async () => {
    const s = await win('setup.html');
    await s.fill('#server', 'http://cabin.example.com');
    await s.click('#ok');
    await s.waitForSelector('#msg:has-text("https://")');
    await s.fill('#server', t.base);
    await s.click('#ok');
    const p = await win('/widget');
    await p.fill('[name=u]', USERS[0]!); await p.fill('[name=p]', PASSWORDS[0]!); await p.click('button.primary');
    await p.waitForSelector('.w-proj');
    const text = await p.innerText('body');
    for (const s of ['潮汐天气台', '50%', '把风浪预警阈值接进海滩详情页', '4 条未读']) assert.ok(text.includes(s), s);
    assert.ok(!text.includes('旧书标签机'), '只显示自己牵头或参与的项目');
    await p.screenshot({ path: join(root, 'tests/artifacts/widget.png'), omitBackground: true });
  });

  test('窗口不进任务栏、标题中性、阻止截屏预览、置顶', async () => {
    const w = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((x: any) => ({ title: x.getTitle(), top: x.isAlwaysOnTop(), protect: x.isContentProtected(), url: x.webContents.getURL() })));
    assert.equal(w.length, 1);
    assert.deepEqual({ ...w[0], url: '' }, { title: '桌面组件', top: true, protect: true, url: '' });
  });

  test('折叠：内容窗口被销毁，只剩中性图标', async () => {
    const p = await win('/widget');
    await p.click('[aria-label=折叠]').catch(() => {});
    const orb = await win('orb.html');
    await until(() => urls().length === 1, '只剩图标窗口');
    const html = await orb.content();
    for (const s of SECRETS) assert.ok(!html.includes(s));
    assert.equal((await orb.innerText('body')).trim(), '');
    await orb.screenshot({ path: join(root, 'tests/artifacts/orb.png'), omitBackground: true });
  });

  test('锁定：销毁窗口、服务器会话同步锁定，再次展开必须输入 PIN', async () => {
    let p = await expand();
    await p.waitForSelector('.w-proj');
    await p.click('[aria-label=锁定]').catch(() => {});
    await until(async () => { const s = await state(); return s.orb && !s.panel; }, '回到图标');
    await until(() => locked() === 1, '服务器会话锁定');
    p = await expand();
    await p.waitForSelector('.pin-keys');
    const html = await p.content();
    for (const s of SECRETS) assert.ok(!html.includes(s));
    await p.screenshot({ path: join(root, 'tests/artifacts/widget-pin.png'), omitBackground: true });
    await unlock(p);
  });

  test('快捷键已注册，触发后立即隐藏到托盘并锁定', async () => {
    assert.ok(await app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('Control+Alt+L')), '快捷键已注册');
    await app.evaluate(() => (globalThis as any).__cabin.lockNow({ hide: true }));
    await until(async () => { const s = await state(); return !s.orb && !s.panel; }, '全部窗口消失');
    await until(() => locked() === 1, '服务器会话锁定');
    assert.equal(app.windows().length, 0);
  });

  test('真实按键 Ctrl+Alt+L（需要可交互的桌面会话）', async (ctx) => {
    await app.evaluate(() => (globalThis as any).__cabin.showOrb());
    await win('orb.html');
    try {
      execFileSync('powershell', ['-NoProfile', '-Command', "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('^%l')"], { stdio: 'pipe' });
    } catch {
      return ctx.skip('当前会话不允许注入按键，需要人工按一次确认');
    }
    await until(async () => !(await state()).orb, '全部窗口消失');
  });

  test('锁屏、休眠与恢复时自动锁定', async () => {
    for (const ev of ['lock-screen', 'suspend', 'resume']) {
      await app.evaluate(() => (globalThis as any).__cabin.showOrb());
      await unlock(await expand());
      await app.evaluate((_e, n) => (globalThis as any).__cabin.emitPower(n), ev);
      await until(async () => { const s = await state(); return s.orb && !s.panel; }, ev);
      await until(() => locked() === 1, ev + ' 后服务器锁定');
    }
  });

  test('长时间不操作：服务器锁定后组件自动收起', async () => {
    const p = await expand();
    await unlock(p);
    t.app.db.run("UPDATE sessions SET last_active = last_active - 3600000 WHERE client = 'widget'");
    await until(async () => !(await state()).panel, '自动收起').catch(async () => {
      // 实时通道每 20 秒检查一次会话
      for (let i = 0; i < 150 && (await state()).panel; i++) await new Promise((r) => setTimeout(r, 100));
    });
    const s = await state();
    assert.ok(s.orb && !s.panel);
  });

  test('重新启动默认锁定，且本机文件不含项目内容或凭据', async () => {
    await unlock(await expand());
    await app.evaluate(() => (globalThis as any).__cabin.fold());
    assert.equal(locked(), 0, '退出前处于解锁状态');
    await app.close();
    const scan = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? scan(join(d, e.name)) : [join(d, e.name)]));
    for (const f of scan(dir)) {
      if (statSync(f).size > 30e6) continue;
      const b = readFileSync(f);
      for (const s of [...SECRETS, PASSWORDS[0]!, '493027']) assert.ok(!b.includes(Buffer.from(s)) && !b.includes(Buffer.from(s, 'utf16le')), `${f} 含有 ${s}`);
    }
    app = await start();
    await win('orb.html');
    await until(() => locked() === 1, '启动后服务器会话已锁定');
    const p = await expand();
    await p.waitForSelector('.pin-keys');
    assert.equal(await p.locator('.w-proj').count(), 0);
  });

  test('连不上服务器时不展示内容，只有中性提示；恢复后仍需 PIN', async () => {
    await app.evaluate(() => (globalThis as any).__cabin.lockNow());
    await until(async () => (await state()).orb, '图标');
    const port = Number(new URL(t.base).port), srv = t.app.server;
    srv.closeAllConnections();
    await new Promise((r) => srv.close(r));
    await (await win('orb.html')).click('#orb');
    const p = await win('offline.html');
    assert.match(await p.innerText('body'), /暂时连接不上/);
    await new Promise<void>((r) => srv.listen(port, '127.0.0.1', () => r()));
    await p.click('#retry').catch(() => {});
    await (await win('/widget')).waitForSelector('.pin-keys');
  });
});
