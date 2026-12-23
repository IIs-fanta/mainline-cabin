import { Component, type ReactNode, StrictMode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/red-hat-display';
import './styles.css';
import { applyMotion, getAuth, loadOverview, lock, refreshAuth, usePath, useStore } from './api.ts';
import { Avatar } from './avatars.tsx';
import { Gate, PinSetup, takeFresh } from './auth.tsx';
import { Board } from './board.tsx';
import { Home } from './home.tsx';
import { Ideas } from './ideas.tsx';
import { Me } from './me.tsx';
import { ProjectMap } from './map.tsx';
import { Notes } from './notes.tsx';
import { ProgressPage } from './progress.tsx';
import { ProjectPage } from './project.tsx';
import { A, Dialog, Empty, Icon, type IconName, Loading, Mark, Toasts, toast } from './ui.tsx';
import { Widget } from './widget.tsx';

const NAV: [string, IconName, string][] = [['/', 'home', '主线'], ['/progress', 'chart', '进度'], ['/ideas', 'bulb', '灵感'], ['/notes', 'book', '知识'], ['/board', 'chat', '留言']];

function Page({ path }: { path: string }) {
  let m;
  if (path === '/') return <Home />;
  if (path === '/progress') return <ProgressPage />;
  if ((m = /^\/projects\/(\d+)\/map$/.exec(path))) return <ProjectMap key={m[1]} id={Number(m[1])} />;
  if ((m = /^\/projects\/(\d+)$/.exec(path))) return <ProjectPage key={m[1]} id={Number(m[1])} />;
  if ((m = /^\/ideas(?:\/(\d+))?$/.exec(path))) return <Ideas openId={m[1] ? Number(m[1]) : undefined} />;
  if (path === '/notes') return <Notes />;
  if (path === '/board') return <Board />;
  if (path === '/me') return <Me />;
  return <div className="page"><Empty title="没有这个页面" action={<A to="/" className="btn ghost">回到主线</A>} /></div>;
}

/** 导航上的滑块：跟随当前页面移动 */
function useSlider(path: string) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const place = () => {
      const box = ref.current, on = box?.querySelector<HTMLElement>('[aria-current=page]');
      if (!box) return;
      box.style.setProperty('--sx', on ? `${on.offsetLeft}px` : '0px');
      box.style.setProperty('--sw', on ? `${on.offsetWidth}px` : '0px');
      box.dataset.on = on ? '1' : '0';
    };
    place();
    // 字体加载完成或窗口变化后链接宽度会变，重新对齐
    const ro = new ResizeObserver(place);
    if (ref.current) ro.observe(ref.current);
    void document.fonts?.ready.then(place);
    return () => ro.disconnect();
  }, [path]);
  return ref;
}

/** 切换页面后的短时间内带 enter 类：卡片错落浮现，之后的数据刷新不会重播 */
function Stage({ path, children }: { path: string; children: ReactNode }) {
  const [on, setOn] = useState(true);
  useLayoutEffect(() => {
    setOn(true);
    const t = setTimeout(() => setOn(false), 900);
    return () => clearTimeout(t);
  }, [path]);
  return <div className={on ? 'stage enter' : 'stage'}>{children}</div>;
}

function Shell() {
  const path = usePath(), o = useStore((s) => s.overview), online = useStore((s) => s.online);
  const [pin, setPin] = useState<null | { password: string }>(null);
  const top = useSlider(path), bottom = useSlider(path);
  useLayoutEffect(() => { scrollTo(0, 0); }, [path.replace(/^\/ideas\/.*/, '/ideas')]);
  useEffect(() => {
    const a = getAuth();
    if (a.state === 'ready' && !a.has_pin) { const p = takeFresh(); if (p) setPin({ password: p }); }
  }, []);
  const on = (to: string) => (to === '/' ? path === '/' || path.startsWith('/projects/') : path.startsWith(to));
  const links = NAV.map(([to, icon, label]) => (
    <A key={to} to={to} className="nav-link" aria-current={on(to) ? 'page' : undefined}>
      <span className="nav-ic"><Icon n={icon} size={20} /></span>
      <span>{label}</span>
      {to === '/board' && !!o?.unread && <i className="dot-badge" aria-label={`${o.unread} 条未读`}>{o.unread > 99 ? '99+' : o.unread}</i>}
    </A>
  ));
  const inMap = /^\/projects\/\d+\/map$/.test(path);
  return (
    <>
      <a className="skip" href="#main">跳到主要内容</a>
      {!inMap && <header className="topbar">
        <A to="/" className="brand" aria-label="主线舱"><Mark size={32} /><span>主线舱</span></A>
        <nav className="nav top" aria-label="主导航" ref={top}><span className="nav-slider" aria-hidden />{links}</nav>
        <span className="grow" />
        <button onClick={() => void lock()} className="icon-btn lock-btn" aria-label="锁定" title="锁定"><Icon n="lock" size={20} /></button>
        <A to="/me" className={'me-btn' + (path === '/me' ? ' on' : '')} aria-label="我的">{o ? <Avatar id={o.me.avatar} size={34} /> : <span />}</A>
      </header>}
      {!online && <div className="offline" role="status">网络已断开。内容暂时无法保存，恢复后会自动同步。</div>}
      <main id="main" tabIndex={-1}>{o ? <Stage path={path.replace(/^\/ideas\/.*/, '/ideas')}><Page path={path} /></Stage> : <div className="page"><Loading />{!online && <Empty title="暂时连接不上" action={<button className="btn primary" onClick={() => void loadOverview()}>重新连接</button>} />}</div>}</main>
      {!inMap && <nav className="nav bottom" aria-label="主导航（底部）" ref={bottom}><span className="nav-slider" aria-hidden />{links}</nav>}
      {pin && <Dialog title="设置六位 PIN" onClose={() => setPin(null)}><p className="muted">以后在这台设备上锁定后，用 PIN 就能快速解锁。</p><PinSetup password={pin.password} onDone={() => { setPin(null); void loadOverview(); toast('PIN 已保存'); }} /></Dialog>}
    </>
  );
}

function App() {
  const auth = useStore((s) => s.auth), path = usePath();
  if (path.startsWith('/widget')) return <Widget />;
  return <>{auth.state === 'ready' ? <Shell /> : <Gate />}<Toasts /></>;
}

class Guard extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError = () => ({ broken: true });
  render() {
    return this.state.broken ? <div className="gate"><div className="gate-card"><h1>页面出了点问题</h1><p className="muted">已保存的内容不受影响。</p><button className="btn primary" onClick={() => location.reload()}>重新打开</button></div></div> : this.props.children;
  }
}

/* 显示偏好：用户选择优先；低配置设备默认节能 */
const saved = localStorage.getItem('lite'), root = document.documentElement;
root.dataset.lite = saved ?? ((navigator.hardwareConcurrency || 8) <= 2 ? '1' : '0');
applyMotion();
if (location.pathname.startsWith('/widget')) root.dataset.widget = '1';

if ('serviceWorker' in navigator && import.meta.env.PROD && !root.dataset.widget) void navigator.serviceWorker.register('/sw.js').catch(() => {});
void refreshAuth();
createRoot(document.getElementById('root')!).render(<StrictMode><Guard><App /></Guard></StrictMode>);
