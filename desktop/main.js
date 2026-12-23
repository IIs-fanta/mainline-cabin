'use strict';
/**
 * 主线舱桌面组件
 *
 * 窗口只有三种：
 *   orb   中性圆形图标（本地页面，不联网、不含任何项目内容）
 *   panel 内容窗口（加载服务器上的 /widget 页面，复用同一套登录、权限和界面）
 *   setup 首次填写服务器地址与设置
 *
 * 隐私规则：折叠、锁定、隐藏时直接销毁 panel 窗口及其渲染进程，而不是盖一层遮罩。
 */
const { app, BrowserWindow, Menu, Tray, globalShortcut, ipcMain, nativeImage, powerMonitor, screen, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

// 界面基本静止，不需要独立 GPU 进程；关闭预备渲染进程，减少常驻内存
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-features', 'SpareRendererForSitePerProcess');
if (process.env.CABIN_USER_DATA) app.setPath('userData', process.env.CABIN_USER_DATA);
if (!app.requestSingleInstanceLock()) app.quit();
app.setAppUserModelId('cabin.desktop.widget');

const TITLE = '桌面组件'; // 任务栏、切换器与系统提示中只出现中性名称
const PARTITION = 'persist:cabin';
const DEFAULTS = { server: '', autostart: true, pinned: true, hotkey: 'Control+Alt+L', orb: null, panel: null, firstRun: true };
const HOTKEYS = ['Control+Alt+L', 'Control+Shift+Space', 'Alt+Shift+H', 'Control+Alt+X'];
const file = () => path.join(app.getPath('userData'), 'settings.json');

/** 本机设置不含账号、密码、PIN 或任何项目数据 */
let cfg = { ...DEFAULTS };
const load = () => { try { cfg = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(file(), 'utf8')) }; } catch { /* 首次启动 */ } };
const save = () => { try { fs.mkdirSync(app.getPath('userData'), { recursive: true }); fs.writeFileSync(file(), JSON.stringify(cfg, null, 2)); } catch { /* 设置保存失败不影响使用 */ } };

let orb = null, panel = null, setup = null, tray = null;
let mustLock = true; // 开机启动默认锁定：下次展开前先让服务器会话进入锁定状态
let hotkeyOk = true;

/* ================= 服务器地址与请求 ================= */
function parseServer(raw) {
  let u;
  try { u = new URL(String(raw).trim()); } catch { return null; }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  return u.protocol === 'https:' || (u.protocol === 'http:' && local) ? u.origin : null;
}
const ses = () => session.fromPartition(PARTITION);

/** 让服务器会话锁定。之后即使有人直接打开页面，也必须先输入 PIN */
async function lockServer() {
  if (!cfg.server) return true;
  try {
    const opt = { credentials: 'include', signal: AbortSignal.timeout(6000) };
    const st = await (await ses().fetch(cfg.server + '/api/auth/state', opt)).json();
    if (st.state !== 'ready' && st.state !== 'onboarding') return true;
    const r = await ses().fetch(cfg.server + '/api/auth/lock', { ...opt, method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF': st.csrf }, body: '{}' });
    return r.ok;
  } catch {
    return false;
  }
}

/* ================= 窗口 ================= */
function onScreen(pos, w, h) {
  if (!pos) return null;
  const a = screen.getDisplayNearestPoint(pos).workArea;
  return { x: Math.min(Math.max(pos.x, a.x), a.x + a.width - w), y: Math.min(Math.max(pos.y, a.y), a.y + a.height - h) };
}
const base = (w, h) => ({
  width: w, height: h, title: TITLE, frame: false, transparent: true, backgroundColor: '#00000000', resizable: false, maximizable: false, minimizable: false,
  fullscreenable: false, skipTaskbar: true, type: 'toolbar', show: false, hasShadow: false, alwaysOnTop: cfg.pinned, icon: path.join(__dirname, 'assets/icon.ico'),
});
const prefs = { contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, spellcheck: false, devTools: !app.isPackaged };

function showOrb() {
  if (orb) { orb.showInactive(); return; }
  const S = 72, a = screen.getPrimaryDisplay().workArea;
  orb = new BrowserWindow({ ...base(S, S), ...(onScreen(cfg.orb, S, S) ?? { x: a.x + a.width - S - 24, y: a.y + Math.round(a.height * 0.62) }), focusable: true, webPreferences: { ...prefs, preload: path.join(__dirname, 'preload-orb.js') } });
  orb.setAlwaysOnTop(cfg.pinned, 'floating');
  orb.loadFile(path.join(__dirname, 'orb.html'));
  orb.once('ready-to-show', () => orb?.showInactive());
  orb.on('closed', () => { orb = null; });
}
const dropOrb = () => { if (orb) { orb.destroy(); orb = null; } };

/** 销毁内容窗口：渲染进程随之结束，内存中的项目内容一并释放 */
function dropPanel() {
  if (!panel) return;
  const p = panel;
  panel = null;
  const b = p.getBounds();
  cfg.panel = { x: b.x, y: b.y };
  save();
  p.hide();
  p.destroy();
}

let opening = false;
async function expand() {
  if (panel) { panel.show(); panel.focus(); return; }
  if (!cfg.server) return openSetup();
  if (opening) return;
  opening = true;
  try {
    // 需要锁定却没能通知到服务器时不展示内容；断网状态下页面本身也读不到数据
    if (mustLock && (await lockServer())) mustLock = false;
    const W = 356, H = 566, o = orb?.getBounds() ?? { x: 0, y: 0, width: 72 };
    const at = onScreen(cfg.panel ?? { x: o.x + o.width - W, y: o.y - H + 72 }, W, H);
    panel = new BrowserWindow({ ...base(W, H), ...at, webPreferences: { ...prefs, partition: PARTITION, preload: path.join(__dirname, 'preload.js') } });
    const mine = panel;
    // 任务栏预览、窗口缩略图和一般截屏工具看不到内容
    panel.setContentProtection(true);
    panel.setAlwaysOnTop(cfg.pinned, 'floating');
    guard(panel.webContents);
    panel.on('page-title-updated', (e) => e.preventDefault());
    // 被系统或 Alt+F4 关闭时，等同于锁定并收进托盘
    panel.on('closed', () => { if (panel === mine) { panel = null; lockNow({ hide: true }); } });
    panel.once('ready-to-show', () => { if (panel === mine) { mine.show(); dropOrb(); } });
    const target = mustLock ? null : cfg.server + '/widget';
    try {
      if (!target) throw new Error('offline');
      await panel.loadURL(target);
    } catch {
      if (panel === mine) { mine.removeAllListeners('page-title-updated'); await mine.loadFile(path.join(__dirname, 'offline.html')).catch(() => {}); }
    }
  } finally {
    opening = false;
  }
}

/** 内容窗口只允许停留在自己的服务器；其他链接一律交给系统浏览器 */
function guard(wc) {
  const allowed = (u) => u.startsWith(cfg.server + '/');
  wc.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  for (const ev of ['will-navigate', 'will-redirect']) wc.on(ev, (e) => { if (!allowed(e.url)) e.preventDefault(); });
}

function fold() { dropPanel(); showOrb(); }
/** 锁定：先销毁视图，再通知服务器；通知失败会保留标记，下次展开前重试 */
function lockNow({ hide = false } = {}) {
  dropPanel();
  mustLock = true;
  if (hide) dropOrb(); else showOrb();
  lockServer().then((ok) => { if (ok && !panel) mustLock = false; });
  // 无论通知是否成功，展开时服务器都会以锁定状态为准
}
function openSetup() {
  if (setup) return setup.show();
  setup = new BrowserWindow({ width: 460, height: 560, title: TITLE, resizable: false, maximizable: false, autoHideMenuBar: true, backgroundColor: '#f5f6fa', show: false, icon: path.join(__dirname, 'assets/icon.ico'), webPreferences: { ...prefs, preload: path.join(__dirname, 'preload-setup.js') } });
  setup.loadFile(path.join(__dirname, 'setup.html'));
  setup.once('ready-to-show', () => setup?.show());
  setup.on('closed', () => { setup = null; });
}

/* ================= 设置生效 ================= */
function applyAutostart() {
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: cfg.autostart, args: ['--autostart'] });
}
function applyHotkey() {
  globalShortcut.unregisterAll();
  hotkeyOk = globalShortcut.register(cfg.hotkey, () => lockNow({ hide: true }));
}
function buildTray() {
  tray ??= new Tray(nativeImage.createFromPath(path.join(__dirname, 'assets/tray.png')));
  tray.setToolTip(TITLE);
  tray.removeAllListeners('click');
  tray.on('click', () => (panel ? fold() : orb ? expand() : showOrb()));
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '展开', click: () => { showOrb(); expand(); } },
    { label: '锁定并隐藏', accelerator: cfg.hotkey, registerAccelerator: false, click: () => lockNow({ hide: true }) },
    { type: 'separator' },
    { label: '保持置顶', type: 'checkbox', checked: cfg.pinned, click: (i) => update({ pinned: i.checked }) },
    { label: '开机自启', type: 'checkbox', checked: cfg.autostart, click: (i) => update({ autostart: i.checked }) },
    { label: '设置…', click: openSetup },
    { type: 'separator' },
    { label: '退出', click: () => { lockNow({ hide: true }); lockServer().finally(() => app.quit()); } },
  ]));
}
function update(p) {
  cfg = { ...cfg, ...p };
  save();
  if ('autostart' in p) applyAutostart();
  if ('hotkey' in p) applyHotkey();
  if ('pinned' in p) for (const w of [orb, panel]) w?.setAlwaysOnTop(cfg.pinned, 'floating');
  buildTray();
}

/* ================= 页面可调用的接口：逐一校验来源 ================= */
const from = (win, e) => win && !win.isDestroyed() && e.sender === win.webContents && e.senderFrame === win.webContents.mainFrame;
ipcMain.on('panel', (e, action, arg) => {
  if (!from(panel, e)) return;
  if (action === 'fold') fold();
  if (action === 'hide') lockNow({ hide: true });
  if (action === 'locked') { mustLock = true; dropPanel(); showOrb(); }
  if (action === 'retry') { dropPanel(); expand(); }
  if (action === 'open' && typeof arg === 'string' && /^\/[\w/-]*$/.test(arg)) shell.openExternal(cfg.server + arg);
});
let drag = null;
ipcMain.on('orb', (e, action) => {
  if (!from(orb, e)) return;
  if (action === 'expand') expand();
  if (action === 'menu') tray?.popUpContextMenu();
  if (action === 'drag-start') { const c = screen.getCursorScreenPoint(), b = orb.getBounds(); drag = { dx: c.x - b.x, dy: c.y - b.y }; }
  if (action === 'drag-move' && drag) { const c = screen.getCursorScreenPoint(); orb.setBounds({ x: c.x - drag.dx, y: c.y - drag.dy, width: 72, height: 72 }); }
  if (action === 'drag-end') { drag = null; const b = orb.getBounds(); cfg.orb = onScreen(b, 72, 72); orb.setPosition(cfg.orb.x, cfg.orb.y); save(); }
});
ipcMain.handle('setup:get', (e) => (from(setup, e) ? { server: cfg.server, autostart: cfg.autostart, pinned: cfg.pinned, hotkey: cfg.hotkey, hotkeys: HOTKEYS, hotkeyOk } : null));
ipcMain.handle('setup:save', async (e, v) => {
  if (!from(setup, e) || !v) return { error: '无法保存' };
  const server = parseServer(v.server);
  if (!server) return { error: '请填写以 https:// 开头的网址' };
  try {
    const r = await (await ses().fetch(server + '/api/health', { signal: AbortSignal.timeout(8000) })).json();
    if (!r.ok) throw new Error();
  } catch {
    return { error: '连接不上这个地址，请检查网址和网络' };
  }
  if (server !== cfg.server) { dropPanel(); await ses().clearStorageData(); }
  update({ server, autostart: !!v.autostart, pinned: !!v.pinned, hotkey: HOTKEYS.includes(v.hotkey) ? v.hotkey : cfg.hotkey, firstRun: false });
  if (!hotkeyOk) return { error: '这个快捷键已被其他程序占用，请换一个' };
  setup?.close();
  showOrb();
  expand();
  return { ok: true };
});

/* ================= 启动 ================= */
app.on('second-instance', () => (cfg.server ? showOrb() : openSetup()));
app.on('window-all-closed', () => { /* 留在托盘 */ });
app.whenReady().then(() => {
  load();
  Menu.setApplicationMenu(null);
  ses().setPermissionRequestHandler((_wc, _p, done) => done(false));
  ses().setPermissionCheckHandler(() => false);
  buildTray();
  applyHotkey();
  if (cfg.firstRun) save();
  applyAutostart();
  for (const ev of ['lock-screen', 'suspend', 'resume', 'shutdown']) powerMonitor.on(ev, () => lockNow({ hide: !orb && !panel }));
  screen.on('display-metrics-changed', () => { if (orb) { const p = onScreen(orb.getBounds(), 72, 72); orb.setPosition(p.x, p.y); } });
  if (cfg.server) { showOrb(); lockServer().then((ok) => { if (ok && !panel) mustLock = false; }); } else openSetup();
});
app.on('will-quit', () => globalShortcut.unregisterAll());

// 仅供自动化测试读取状态；正式安装包中不存在
if (!app.isPackaged) globalThis.__cabin = { state: () => ({ orb: !!orb, panel: !!panel, setup: !!setup, mustLock, cfg }), lockNow, fold, expand, showOrb, emitPower: (n) => powerMonitor.emit(n) };
