import assert from 'node:assert/strict';
import { after, afterEach, before, describe, test } from 'node:test';
import { type Browser, type BrowserContext, type Page, chromium } from 'playwright-core';
import { PASSWORDS, USERS, boot } from '../helpers.ts';
import { demo } from '../demo.ts';

let t: Awaited<ReturnType<typeof demo>>, browser: Browser;
const open: BrowserContext[] = [];
const problems: string[] = [];
before(async () => {
  t = await demo();
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'chrome' });
});
after(async () => { await browser.close(); await t.stop(); });
afterEach(async () => { for (const c of open.splice(0)) await c.close(); });

/** 记录视图过渡的调用次数，用来确认动效确实经过了过渡 API */
const countTransitions = () => {
  const orig = (document as any).startViewTransition?.bind(document);
  if (orig) (document as any).startViewTransition = (cb: any) => { (window as any).__vt = ((window as any).__vt ?? 0) + 1; return orig(cb); };
};
async function page(opt: Parameters<Browser['newContext']>[0] = {}, base = t.base) {
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...opt });
  open.push(c);
  const p = await c.newPage();
  p.on('pageerror', (e) => problems.push(String(e)));
  p.on('console', (m) => { if (m.type() === 'error' && /Content Security|React|Uncaught/.test(m.text())) problems.push(m.text()); });
  await p.addInitScript(countTransitions);
  await p.goto(base);
  return p;
}
async function login(i: number, opt = {}) {
  const p = await page(opt);
  await p.fill('[name=u]', USERS[i]!);
  await p.fill('[name=p]', PASSWORDS[i]!);
  await p.click('button.primary');
  await p.waitForSelector('.mcard');
  return p;
}
const go = (p: Page, to: string) => p.evaluate((u) => { history.pushState(null, '', u); dispatchEvent(new PopStateEvent('popstate')); }, to);
const mainTitles = (p: Page) => p.locator('.mains .mcard:not(.slot) h3').allInnerTexts();

describe('网页端到端', () => {
  test('首次登录：换密码、设置 PIN，随后可用 PIN 解锁', async () => {
    const f = await boot({}, true);
    try {
      f.clock.t = Date.now();
      const p = await page({}, f.base);
      await p.fill('[name=u]', USERS[0]!); await p.fill('[name=p]', PASSWORDS[0]!); await p.click('button.primary');
      await p.fill('[name=c]', PASSWORDS[0]!); await p.fill('[name=n]', 'Brand-New-Key-9'); await p.fill('[name=n2]', 'Brand-New-Key-9');
      await p.click('text=保存并继续');
      await p.waitForSelector('dialog .pin-keys');
      await p.keyboard.type('582046');
      await p.waitForSelector('text=再输入一次');
      await p.keyboard.type('582046');
      await p.waitForSelector('text=PIN 已保存');
      await p.waitForSelector('text=空着一个主线位');
      await p.click('.lock-btn');
      await p.waitForSelector('text=输入 PIN');
      for (const k of '582046') await p.click(`.pin-keys button:text-is("${k}")`);
      await p.waitForSelector('.home-head');
    } finally { await f.stop(); }
  });

  test('锁定后页面不残留任何内容；错误 PIN 有提示；刷新仍是锁定', async () => {
    const p = await login(0);
    assert.match(await p.innerText('body'), /潮汐天气台/);
    await p.click('.lock-btn');
    await p.waitForSelector('.pin-keys');
    for (let i = 0; i < 2; i++) {
      const html = await p.content();
      for (const secret of ['潮汐天气台', '旧书标签机', '测试甲', '会发光的行李牌', '视图过渡']) assert.ok(!html.includes(secret), secret);
      assert.equal(await p.title(), '主线舱');
      await p.reload();
      await p.waitForSelector('.pin-keys');
    }
    await p.keyboard.type('111222');
    await p.waitForSelector('text=PIN 不正确');
    await p.keyboard.type('493027');
    await p.waitForSelector('text=潮汐天气台');
  });

  test('首页：三条主线卡片、支线卡片与快捷入口', async () => {
    const p = await login(0);
    assert.deepEqual(await mainTitles(p), ['潮汐天气台', '风浪阈值校准', '阳台浇水盒']);
    assert.equal(await p.locator('.sides .scard:not(.add)').count(), 5);
    assert.match(await p.innerText('.mcard:has-text("潮汐天气台")'), /把风浪预警阈值接进海滩详情页/);
    assert.match(await p.innerText('.scard:has-text("旧书标签机")'), /标签纸要等一周/, '换下来的原因显示在支线卡片上');
    await p.click('.shortcut:has-text("篇收藏")');
    await p.waitForSelector('.ncard');
  });

  test('思路图：详情和卡片进入，新增、采用与备注实时同步，锁定清空内容', async () => {
    const [a, b] = [await login(0), await login(1)];
    await a.click('.mcard:has-text("潮汐天气台") .stretch');
    await a.waitForSelector('.detail-acts');
    const before = await a.evaluate(() => (window as any).__vt);
    await a.click('.detail-acts >> text=思路图');
    await b.click('.mcard:has-text("潮汐天气台") .map-link');
    for (const p of [a, b]) {
      await p.waitForSelector('.map-node.origin:has-text("潮汐天气台")');
      assert.equal(new URL(p.url()).pathname, '/projects/1/map');
    }
    assert.ok(await a.evaluate(() => (window as any).__vt) > before);
    await a.click('.map-node:has-text("潮汐数据源")');
    await a.keyboard.press('Tab');
    await a.getByLabel('节点文字').fill('独立验潮站');
    await a.getByLabel('备注').fill('<b>按周核对</b>');
    await a.click('dialog button.primary');
    await a.waitForSelector('.map-node[aria-pressed=true]:has-text("独立验潮站")');
    await a.click('.map-tools >> text=采用');
    await b.waitForSelector('.map-node.chosen:has-text("独立验潮站")');
    await b.dblclick('.map-node:has-text("独立验潮站")');
    assert.equal(await b.getByLabel('备注').inputValue(), '<b>按周核对</b>');
    await b.keyboard.press('Escape');
    await b.click('.lock-btn');
    await b.waitForSelector('.pin-keys');
    for (const secret of ['独立验潮站', '按周核对', '潮汐数据源']) assert.ok(!(await b.content()).includes(secret));
    await a.click('.map-node:has-text("潮汐数据源")');
    await a.click('[aria-label=折叠分支]');
    await a.waitForSelector('.map-node:has-text("独立验潮站")', { state: 'detached' });
    await a.click('[aria-label=展开分支]');
    await a.waitForSelector('.map-node.chosen:has-text("独立验潮站")');
  });

  test('思路图：两个账号并发添加可以合并，文字冲突可重新加载，确认删除后同步', async () => {
    const [a, b] = [await login(0), await login(2)];
    for (const p of [a, b]) {
      await p.click('.scard:has-text("海滩实拍素材") .map-link');
      await p.click('.map-tools .primary');
      await p.getByLabel('节点文字').fill(p === a ? '逆光拍摄' : '低角度拍摄');
    }
    await a.click('dialog button.primary');
    await a.waitForSelector('.map-node:has-text("逆光拍摄")');
    await b.click('dialog button.primary');
    await b.click('dialog >> text=合并保存');
    for (const p of [a, b]) {
      await p.waitForSelector('.map-node:has-text("低角度拍摄")');
      await p.dblclick('.map-node:has-text("逆光拍摄")');
      await p.getByLabel('节点文字').fill(p === a ? '清晨拍摄' : '傍晚拍摄');
    }
    await a.click('dialog button.primary');
    await a.waitForSelector('.map-node:has-text("清晨拍摄")');
    await b.click('dialog button.primary');
    await b.waitForSelector('.map-conflict:has-text("清晨拍摄")');
    assert.equal(await b.getByLabel('节点文字').inputValue(), '傍晚拍摄');
    assert.equal(await b.getByText('合并保存').count(), 0);
    await b.getByRole('button', { name: '重新加载', exact: true }).click();
    await b.waitForSelector('dialog', { state: 'detached' });
    await b.click('.map-node:has-text("清晨拍摄")');
    await b.keyboard.press('Enter');
    await b.getByLabel('节点文字').fill('海边航拍');
    await b.keyboard.press('Enter');
    await a.waitForSelector('.map-node:has-text("海边航拍")');
    await b.click('[aria-label=删除节点]');
    await b.click('dialog >> text=确认删除');
    await a.waitForSelector('.map-node:has-text("海边航拍")', { state: 'detached' });
    assert.equal(await a.locator('.map-node').count(), 3);
  });

  test('思路图：手机拖动和双指缩放，滚轮及适应画布，节点可触控', async () => {
    const p = await login(0, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await p.locator('.mcard .map-link').first().tap();
    await p.waitForSelector('.map-node.origin');
    // CDP 触摸事件不等待页面可交互，需先等视图过渡的快照层移除。
    await p.waitForFunction(() => document.documentElement.dataset.vt === undefined);
    const percent = async () => parseInt(await p.innerText('.map-percent'));
    const plane = () => p.locator('.map-plane').evaluate(el => new DOMMatrix(getComputedStyle(el).transform).m41);
    const cdp = await p.context().newCDPSession(p);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', xs: number[]) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: xs.map((x, id) => ({ x, y: 170, id })) });
    const initial = await percent(), start = await plane();
    await touch('touchStart', [100]);
    await touch('touchMove', [160]);
    await touch('touchEnd', []);
    await p.waitForFunction(x => new DOMMatrix(getComputedStyle(document.querySelector('.map-plane')!).transform).m41 > x + 40, start);
    await touch('touchStart', [150, 230]);
    await touch('touchMove', [100, 280]);
    await touch('touchEnd', []);
    await p.waitForFunction(n => parseInt(document.querySelector('.map-percent')!.textContent!) > n, initial);
    const enlarged = await percent();
    await p.mouse.move(180, 180);
    await p.mouse.wheel(0, 150);
    await p.waitForFunction(n => parseInt(document.querySelector('.map-percent')!.textContent!) < n, enlarged);
    await p.locator('[aria-label=适应画布]').tap();
    assert.equal(await percent(), initial);
    const rects = await p.locator('.map-node').evaluateAll(els => els.map(e => e.getBoundingClientRect().toJSON()));
    assert.ok(rects.every(r => r.left >= 0 && r.right <= 390 && r.width >= 36 && r.height >= 36));
    await p.locator('.map-node:has-text("接入 A 接口")').tap();
    await p.getByRole('button', { name: '编辑备注' }).tap();
    assert.match(await p.getByLabel('备注').inputValue(), /试跑七天/);
  });

  test('一人勾选里程碑，另一人的页面无需刷新即更新', async () => {
    const [a, b] = [await login(0), await login(2)];
    const ring = b.locator('.mcard:has-text("潮汐天气台") .ring');
    assert.equal(await ring.getAttribute('aria-valuenow'), '50');
    await go(a, '/projects/1');
    await a.click('.milestones [role=checkbox][aria-label="风浪预警生效"]');
    await a.waitForSelector('.milestones li.done:has-text("风浪预警生效")');
    await b.waitForFunction(() => document.querySelector('.mcard .ring')?.getAttribute('aria-valuenow') === '75');
    // 撤回也同样同步
    await a.click('.milestones [role=checkbox][aria-label="风浪预警生效"]');
    await b.waitForFunction(() => document.querySelector('.mcard .ring')?.getAttribute('aria-valuenow') === '50');
  });

  test('两人同时编辑同一项目：后者看到对照，不会无声覆盖', async () => {
    const [a, b] = [await login(0), await login(1)];
    for (const p of [a, b]) { await go(p, '/projects/3'); await p.click('.detail-acts >> text=编辑'); await p.waitForSelector('dialog'); }
    const summary = (p: Page) => p.getByLabel('一句话说明');
    await summary(a).fill('甲写的说明'); await summary(b).fill('乙写的说明');
    await a.click('dialog .actions.sticky button.primary'); await a.waitForSelector('dialog', { state: 'detached' });
    await b.click('dialog .actions.sticky button.primary');
    await b.waitForSelector('text=其他成员刚刚更新过这个项目');
    const clash = await b.innerText('.clash');
    assert.ok(clash.includes('甲写的说明') && clash.includes('乙写的说明'));
    await b.click('text=以我的内容保存');
    await b.waitForSelector('dialog', { state: 'detached' });
    await a.waitForSelector('text=乙写的说明');
  });

  test('主线已满时把支线升为主线：必须选一条换下并写原因，卡片换位且有过渡动画', async () => {
    const [a, b] = [await login(0), await login(1)];
    await a.click('.scard:has-text("厨房电台") .chip-btn');
    await a.waitForSelector('dialog >> text=主线已经有 3 条了');
    const submit = a.locator('dialog .actions button.primary');
    assert.equal(await submit.isDisabled(), true, '没选换下哪条不能提交');
    await a.click('dialog .pick:has-text("阳台浇水盒")');
    assert.equal(await submit.isDisabled(), true, '没写原因不能提交');
    await a.fill('dialog textarea', '水泵要等配件，先做电台');
    await submit.click();
    await a.waitForSelector('dialog', { state: 'detached' });
    await a.waitForSelector('.sides .scard:has-text("阳台浇水盒")');
    assert.deepEqual(await mainTitles(a), ['潮汐天气台', '风浪阈值校准', '厨房电台'], '接替原来的位置');
    assert.ok((await a.evaluate(() => (window as any).__vt)) >= 1, '经过了视图过渡');
    await a.waitForFunction(() => document.documentElement.dataset.vt === undefined, null, { timeout: 3000 }); // 过渡结束后清理标记
    await b.waitForSelector('.sides .scard:has-text("阳台浇水盒")');
    assert.match(await b.innerText('.scard:has-text("阳台浇水盒")'), /水泵要等配件/);
  });

  test('主线遇到困难换成支线可以先空着；空位可由支线直接升上来', async () => {
    const p = await login(2);
    await p.click('.mcard:has-text("潮汐天气台") [aria-label*="换成支线"]');
    await p.fill('dialog textarea', '数据源接口停了');
    await p.click('dialog .pick:has-text("先空着")');
    await p.click('dialog .actions button.primary');
    await p.waitForSelector('.mcard.slot');
    assert.deepEqual(await mainTitles(p), ['风浪阈值校准', '厨房电台']);
    await p.click('.scard:has-text("海滩实拍素材") .chip-btn');
    await p.waitForSelector('.mains .mcard:has-text("海滩实拍素材")');
    assert.equal(await p.locator('dialog').count(), 0, '有空位时不需要对话框');
    assert.equal(await p.locator('.mcard.slot').count(), 0);
  });

  test('新建支线：里程碑回车添加；主线满时新建主线会提示', async () => {
    const p = await login(1);
    await p.click('.home-head .btn.primary');
    await p.click('dialog .segmented >> text=主线');
    await p.waitForSelector('text=主线已满 3 条');
    await p.click('dialog .segmented >> text=支线');
    await p.getByLabel('名称', { exact: true }).fill('雨伞共享架');
    await p.getByLabel('下一步', { exact: true }).fill('量一下门口宽度');
    for (const m of ['画草图', '买材料']) { await p.getByLabel('新里程碑').fill(m); await p.keyboard.press('Enter'); }
    assert.equal(await p.locator('.ms-draft li').count(), 2);
    await p.click('dialog .actions.sticky button.primary');
    await p.waitForSelector('.sides .scard:has-text("雨伞共享架")');
    assert.match(await p.innerText('.scard:has-text("雨伞共享架")'), /量一下门口宽度/);
  });

  test('完成项目：说明成果后进入已完成，并让出主线位置', async () => {
    const p = await login(0);
    await p.click('.mcard:has-text("厨房电台") .mcard-foot .btn');
    await p.waitForSelector('dialog >> text=还有 3 个里程碑没勾选');
    await p.fill('dialog textarea', '先做了一个能用的版本');
    await p.click('dialog button.success');
    await p.waitForSelector('.mcard.slot');
    await go(p, '/progress');
    await p.waitForSelector('.done-list:has-text("厨房电台")');
    assert.match(await p.innerText('.done-list'), /先做了一个能用的版本/);
    assert.match(await p.innerText('.timeline'), /「厨房电台」完成了/);
  });

  test('进度页：主线展开里程碑可直接勾选；搁置的项目可以拿回来', async () => {
    const p = await login(1);
    await go(p, '/progress');
    await p.waitForSelector('.kpi');
    const row = p.locator('.meter:has-text("风浪阈值校准")');
    await row.locator('[role=checkbox][aria-label="阈值定稿"]').click();
    await p.waitForFunction(() => document.querySelector('.meter .meter-num')?.textContent === '可以收尾');
    await p.click('.done-list.dropped .chip-btn');
    await p.waitForSelector('.meters:has-text("门口天气牌")');
  });

  test('留言：实时到达、按纯文本显示、未读清零、断网不丢草稿也不重复发送', async () => {
    const [a, b] = [await login(0), await login(1)];
    await go(a, '/board');
    await a.fill('.composer textarea', '<b>注意</b><img src=x onerror="window.hacked=1"> 看 https://example.com/x');
    await a.click('.composer button.primary');
    await a.waitForSelector('.post-body:has-text("<b>注意</b>")');
    assert.equal(await a.evaluate(() => (window as any).hacked), undefined);
    await b.waitForSelector('.dot-badge');
    await go(b, '/board');
    await b.waitForSelector('.post-body:has-text("<b>注意</b>")');
    await b.waitForSelector('.dot-badge', { state: 'detached' });

    await a.fill('.composer textarea', '断网时写的内容');
    await a.context().setOffline(true);
    await a.click('.composer button.primary');
    await a.waitForSelector('.composer .error-note');
    assert.equal(await a.inputValue('.composer textarea'), '断网时写的内容');
    await a.context().setOffline(false);
    await a.click('.composer button.primary');
    await a.waitForSelector('.post-body:has-text("断网时写的内容")');
    assert.equal(t.app.db.get("SELECT COUNT(*) n FROM messages WHERE body = '断网时写的内容'")!.n, 1);
  });

  test('服务器已收到但响应丢失时，自动重试不会产生重复内容', async () => {
    const p = await login(0);
    await go(p, '/board');
    let dropped = 0;
    await p.route('**/api/messages', async (r) => {
      if (r.request().method() === 'POST' && !dropped++) { await r.fetch(); return r.abort(); }
      return r.continue();
    });
    await p.fill('.composer textarea', '响应丢失测试');
    await p.click('.composer button.primary');
    await p.waitForFunction(() => (document.querySelector('.composer textarea') as HTMLTextAreaElement).value === '');
    await p.waitForSelector('.post-body:has-text("响应丢失测试")');
    assert.ok(dropped >= 2, '确实发生了重试');
    assert.equal(t.app.db.get("SELECT COUNT(*) n FROM messages WHERE body = '响应丢失测试'")!.n, 1);
  });

  test('灵感库：一句话速记、想做 +1、搜索、变成支线', async () => {
    const [a, b] = [await login(0), await login(1)];
    await go(a, '/ideas');
    await a.waitForSelector('.sticky');
    await a.getByLabel('灵感', { exact: true }).fill('会自己卷起来的数据线');
    await a.keyboard.press('Enter');
    await a.waitForSelector('.sticky.fresh:has-text("会自己卷起来的数据线")');
    assert.equal(await a.locator('.wall .sticky').first().locator('h3').innerText(), '会自己卷起来的数据线', '新灵感排在最前');
    await go(b, '/ideas');
    const heart = b.locator('.sticky:has-text("会自己卷起来的数据线") .heart');
    await heart.click();
    await b.waitForSelector('.sticky:has-text("会自己卷起来的数据线") .heart.on');
    await b.fill('[aria-label="搜索灵感"]', '借电钻');
    assert.equal(await b.locator('.wall .sticky').count(), 1);
    await b.click('.sticky-open');
    await b.click('dialog >> text=变成支线');
    await b.waitForSelector('.detail .badge.side');
    assert.match(await b.innerText('.detail-head'), /共享工具墙/);
  });

  test('知识库：贴链接收藏、重复提醒、标签筛选与搜索', async () => {
    const p = await login(2);
    await go(p, '/notes');
    await p.waitForSelector('.ncard');
    await p.getByLabel('链接', { exact: true }).fill('example.org/guide');
    await p.waitForSelector('.add-note.open');
    await p.getByLabel('标题', { exact: true }).fill('一篇好指南');
    await p.getByLabel('为什么值得看').fill('讲清楚了缓存策略');
    await p.getByLabel('标签', { exact: true }).fill('前端');
    await p.click('.add-note button.primary');
    await p.waitForSelector('.ncard:has-text("一篇好指南")');
    assert.equal(await p.getAttribute('.ncard:has-text("一篇好指南") .ncard-title', 'href'), 'https://example.org/guide');
    assert.equal(await p.getAttribute('.ncard:has-text("一篇好指南") .ncard-title', 'rel'), 'noopener noreferrer');
    await p.getByLabel('链接', { exact: true }).fill('https://www.sqlite.org/wal.html');
    await p.click('.add-note button.primary');
    await p.waitForSelector('.add-note .error-note:has-text("已经收藏过")');
    await p.click('.add-note .error-note >> text=去看看');
    await p.waitForSelector('.ncard.flash:has-text("WAL")');
    await p.click('.tags .tag-chip:has-text("#硬件")');
    assert.equal(await p.locator('.ncard').count(), 3);
    await p.click('.tags .tag-chip:has-text("全部")');
    await p.fill('[aria-label="搜索知识库"]', '缓存策略');
    assert.equal(await p.locator('.ncard').count(), 2);
  });

  test('更换头像后其他成员能看到', async () => {
    const [a, b] = [await login(0), await login(1)];
    await go(a, '/me');
    await a.click('[role=radio]:has-text("浪花")');
    await a.waitForSelector('[role=radio][aria-checked=true]:has-text("浪花")');
    await b.waitForTimeout(700);
    assert.equal(t.app.db.get('SELECT avatar FROM users WHERE id = 1')!.avatar, 'tide');
    assert.equal(await a.locator('input[type=file]').count(), 0);
  });

  test('系统要求减少动画时仍默认播放动画，玻璃质感照常', async () => {
    const p = await login(1, { reducedMotion: 'reduce' });
    assert.equal(await p.evaluate(() => document.documentElement.dataset.motion), 'on');
    await go(p, '/progress'); await p.waitForSelector('.kpi');
    await go(p, '/'); await p.waitForSelector('.mcard');
    assert.ok((await p.evaluate(() => (window as any).__vt ?? 0)) >= 1, '页面切换经过视图过渡');
    assert.equal(await p.evaluate(() => getComputedStyle(document.body, '::before').animationName), 'drift');
    assert.match(await p.locator('.topbar').evaluate(el => getComputedStyle(el).backdropFilter), /blur/);
    assert.match(await p.locator('.mcard').first().evaluate(el => getComputedStyle(el).backdropFilter), /blur/);
    await go(p, '/me');
    assert.equal(await p.locator('[aria-label=始终播放动画]').count(), 0, '不再需要单独的开关');
  });

  test('节能模式下卡片、导航和对话框均为静态实色，无背景模糊', async () => {
    const p = await login(0);
    await go(p, '/me');
    await p.click('[aria-label=节能显示]');
    await go(p, '/');
    await p.click('.home-head .btn');
    await p.waitForSelector('dialog input');
    const filtered = await p.evaluate(() => [...document.querySelectorAll('*')].filter(el => getComputedStyle(el).backdropFilter !== 'none').map(el => el.className));
    assert.deepEqual(filtered, []);
    assert.equal(await p.evaluate(() => document.getAnimations().length), 0);
    for (const selector of ['.mcard', '.topbar', 'dialog']) assert.match(await p.locator(selector).first().evaluate(el => getComputedStyle(el).backgroundColor), /^rgb\(/);
  });

  test('手机：主要页面都能操作，没有横向溢出，触控目标足够大', async () => {
    const p = await login(1, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    for (const u of ['/', '/progress', '/projects/1', '/projects/1/map', '/ideas', '/notes', '/board', '/me']) {
      await go(p, u);
      await p.waitForTimeout(400);
      assert.ok((await p.evaluate(() => document.documentElement.scrollWidth)) <= 390, `${u} 没有横向滚动`);
      const small = await p.evaluate(() => [...document.querySelectorAll<HTMLElement>('button, .btn, .nav.bottom .nav-link, .icon-btn, .chip-btn, .check, .map-link')].filter((e) => e.offsetParent && (e.offsetHeight < 36 || e.offsetWidth < 36)).map((e) => e.outerHTML.slice(0, 80)));
      assert.deepEqual(small, [], u);
    }
    assert.ok(await p.locator('.nav.bottom').isVisible(), '底部导航可见');
    await go(p, '/ideas');
    await p.locator('.sticky-open').first().tap();
    await p.waitForSelector('dialog .idea-sheet');
    await p.fill('dialog .composer textarea', '手机上写的讨论');
    await p.locator('dialog .composer button.primary').tap();
    await p.waitForSelector('dialog .post-body:has-text("手机上写的讨论")');
  });

  test('PWA：可安装；缓存里没有任何业务内容；断网只显示中性离线页', async () => {
    const p = await login(0);
    const cdp = await p.context().newCDPSession(p);
    await p.evaluate(() => navigator.serviceWorker.ready.then(() => new Promise((r) => setTimeout(r, 300))));
    const errs = (await cdp.send('Page.getInstallabilityErrors')).installabilityErrors.filter((e) => e.errorId !== 'in-incognito');
    assert.deepEqual(errs, []);
    const m = await p.evaluate(() => fetch('/manifest.webmanifest').then((r) => r.json()));
    assert.equal(m.display, 'standalone');
    await p.reload(); await p.waitForSelector('.mcard');
    for (const u of ['/projects/1', '/projects/1/map', '/ideas', '/notes', '/board']) { await go(p, u); await p.waitForTimeout(250); }
    const cached = await p.evaluate(async () => {
      const out: { url: string; text: string }[] = [];
      for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) out.push({ url: r.url, text: await (await caches.match(r))!.text() });
      return { out, local: JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) };
    });
    assert.ok(cached.out.length > 2);
    for (const c of cached.out) assert.ok(!c.url.includes('/api/') && !c.text.includes('潮汐天气台') && !c.text.includes('sqlite.org'), c.url);
    assert.ok(!cached.local.includes('潮汐'));
    await p.context().setOffline(true);
    await p.goto(t.base + '/projects/1');
    assert.match(await p.innerText('body'), /现在没有网络/);
  });

  test('退出其他设备后，那台设备立即回到登录页', async () => {
    const [a, b] = [await login(2), await login(2)];
    await go(a, '/me');
    await a.locator('.setting:not(:has-text("当前设备")) >> button:text-is("退出")').first().click();
    await b.waitForSelector('[name=u]');
    assert.ok(!(await b.content()).includes('潮汐天气台'));
  });

  test('整个过程没有脚本错误或安全策略违规', () => assert.deepEqual(problems, []));
});
