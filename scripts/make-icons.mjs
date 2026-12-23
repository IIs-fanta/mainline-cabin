// 由 web/public/icon.svg 生成 PWA 与桌面端图标（使用本机 Chrome/Edge 渲染）
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
const svg = readFileSync('web/public/icon.svg', 'utf8');
const full = svg.replaceAll('rx="116"', 'rx="0"'); // 可遮罩图标铺满画布，内容位于安全区内
// 桌面悬浮图标与托盘使用中性圆形标识，不含产品名
const orb = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><radialGradient id="a" cx=".35" cy=".25" r=".9"><stop offset="0" stop-color="#ffffff"/><stop offset=".55" stop-color="#c7cdea"/><stop offset="1" stop-color="#7680a8"/></radialGradient></defs><circle cx="32" cy="32" r="29" fill="url(#a)" stroke="#ffffff" stroke-opacity=".9" stroke-width="3"/><circle cx="32" cy="32" r="8" fill="#5b6cff" fill-opacity=".85"/></svg>`;
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'chrome' });
const page = await browser.newPage();
async function png(markup, size) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>*{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${markup}`);
  return page.screenshot({ omitBackground: true });
}
for (const s of [192, 512]) writeFileSync(`web/public/icon-${s}.png`, await png(svg, s));
writeFileSync('web/public/icon-180.png', await png(full, 180));
writeFileSync('web/public/icon-maskable-512.png', await png(full, 512));
mkdirSync('desktop/assets', { recursive: true });
writeFileSync('desktop/assets/tray.png', await png(orb, 32));
const sizes = [16, 24, 32, 48, 64, 128, 256], imgs = [];
for (const s of sizes) imgs.push(await png(orb, s));
await browser.close();
const head = Buffer.alloc(6 + 16 * sizes.length);
head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
let off = head.length;
sizes.forEach((s, i) => {
  const o = 6 + 16 * i;
  head[o] = head[o + 1] = s === 256 ? 0 : s;
  head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(imgs[i].length, o + 8); head.writeUInt32LE(off, o + 12);
  off += imgs[i].length;
});
writeFileSync('desktop/assets/icon.ico', Buffer.concat([head, ...imgs]));
console.log('图标已生成');
