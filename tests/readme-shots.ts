// 生成 README 截图：node tests/readme-shots.ts（需要先 npm run build，本机有 Chrome）
// 只使用虚构示例数据；输出到 docs/images/
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Browser, type Page, chromium } from 'playwright-core';
import { demo } from './demo.ts';

const out = join(import.meta.dirname, '../docs/images');
mkdirSync(out, { recursive: true });
const t = await demo();
const browser: Browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'chrome' });
const settle = (p: Page, ms = 1800) => p.waitForTimeout(ms); // 等进场动画与过渡结束

async function open(viewport: { width: number; height: number }, mobile = false) {
  const c = await browser.newContext({ viewport, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile });
  const p = await c.newPage();
  await p.goto(t.base);
  await p.fill('[name=u]', 'alpha'); await p.fill('[name=p]', 'Demo-First-2031'); await p.click('button.primary');
  await p.waitForSelector('.mcard');
  return p;
}
const go = async (p: Page, to: string, wait: string) => {
  await p.evaluate((u) => { history.pushState(null, '', u); dispatchEvent(new PopStateEvent('popstate')); }, to);
  await p.waitForSelector(wait); await settle(p);
};
const shot = async (p: Page, name: string) => { await p.mouse.move(p.viewportSize()!.width - 2, p.viewportSize()!.height - 2); await p.waitForTimeout(350); await p.screenshot({ path: join(out, name + '.png') }); };

try {
  const d = await open({ width: 1440, height: 900 });
  await settle(d); await shot(d, 'home');
  await go(d, '/projects/1/map', '.map-tools'); await shot(d, 'map');
  await go(d, '/progress', '.kpi'); await shot(d, 'progress');
  await go(d, '/ideas', '.sticky'); await shot(d, 'ideas');
  await go(d, '/notes', '.ncard'); await shot(d, 'notes');
  await go(d, '/projects/1', '.detail-head'); await shot(d, 'detail');
  await go(d, '/', '.mcard');
  await d.click('.mcard:has-text("潮汐天气台") [aria-label*="换成支线"]');
  await d.waitForSelector('dialog'); await d.fill('dialog textarea', '数据源接口暂停维护，先做风浪阈值');
  await settle(d, 600); await shot(d, 'swap');
  await d.keyboard.press('Escape');
  await d.click('.lock-btn'); await d.waitForSelector('.pin-keys'); await settle(d, 800); await shot(d, 'lock');

  // 手机：三张并排拼成一张
  const m = await open({ width: 390, height: 844 }, true);
  const phones: Buffer[] = [];
  await settle(m); phones.push(await m.screenshot());
  await go(m, '/projects/1/map', '.map-tools'); phones.push(await m.screenshot());
  await go(m, '/ideas', '.sticky'); phones.push(await m.screenshot());
  const board = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  await board.setContent(`<body style="margin:0;display:flex;gap:56px;justify-content:center;align-items:center;height:1000px;background:linear-gradient(135deg,#fde8e1,#e8e5ff 50%,#d9f6f2)">${phones.map((b) =>
    `<img src="data:image/png;base64,${b.toString('base64')}" style="width:390px;border-radius:36px;box-shadow:0 30px 60px -20px #2c3e6a55,0 0 0 8px #fff">`).join('')}</body>`);
  await settle(board, 300);
  await board.screenshot({ path: join(out, 'mobile.png') });

  // 桌面组件截图由 tests/e2e/desktop.test.ts 生成
  const widget = join(import.meta.dirname, 'artifacts/widget.png');
  if (existsSync(widget)) copyFileSync(widget, join(out, 'widget.png'));
  for (const f of ['home', 'map', 'progress', 'ideas', 'notes', 'detail', 'swap', 'lock', 'mobile', 'widget'])
    if (existsSync(join(out, f + '.png'))) console.log(f.padEnd(9), Math.round(readFileSync(join(out, f + '.png')).length / 1024) + ' KB');
} finally {
  await browser.close(); await t.stop();
}
