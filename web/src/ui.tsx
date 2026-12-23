import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { type Failure, type Project, type User, go, motionOK, useAction, useOverview } from './api.ts';
import { Avatar } from './avatars.tsx';

/* ================= 图标：24 网格、圆头 1.7 线 ================= */
const ICONS = {
  map: <><rect x="2" y="9" width="6" height="6" rx="2" /><rect x="16" y="3" width="6" height="6" rx="2" /><rect x="16" y="15" width="6" height="6" rx="2" /><path d="M8 12h2a2 2 0 0 0 2-2V8a2 2 0 0 1 2-2h2M10 12a2 2 0 0 1 2 2v2a2 2 0 0 0 2 2h2" /></>,
  fit: <path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5M9 12h6" />,
  home: <><rect x="3.500" y="4" width="17" height="7" rx="2.500" /><rect x="3.500" y="14" width="7.500" height="6" rx="2" /><rect x="13" y="14" width="7.500" height="6" rx="2" /></>,
  chart: <><path d="M4 19h16" /><rect x="6" y="11" width="3" height="5.500" rx="1.200" /><rect x="10.500" y="7" width="3" height="9.500" rx="1.200" /><rect x="15" y="4" width="3" height="12.500" rx="1.200" /></>,
  bulb: <><path d="M9 17.500h6M10 20.500h4" /><path d="M12 3.500a6 6 0 0 0-3.600 10.800c.6.500 1.100 1.300 1.100 2.200h5c0-.9.500-1.700 1.100-2.200A6 6 0 0 0 12 3.500z" /></>,
  book: <><path d="M4 5.500A2.500 2.500 0 0 1 6.500 3H20v15H6.500A2.500 2.500 0 0 0 4 20.500z" /><path d="M4 20.500A2.500 2.500 0 0 1 6.500 18H20v3H6.500" /><path d="M9 7.500h7" /></>,
  chat: <><path d="M12 4c5 0 8.500 3 8.500 7s-3.500 7-8.500 7c-.9 0-1.800-.1-2.600-.3L5 20l.8-3.700C4.300 15 3.500 13.100 3.500 11 3.500 7 7 4 12 4z" /><path d="M9 11h6" /></>,
  lock: <><rect x="5" y="10.500" width="14" height="9.500" rx="3" /><path d="M8.500 10.500V8a3.500 3.500 0 0 1 7 0v2.500" /></>,
  plus: <path d="M12 5v14M5 12h14" />, check: <path d="m5 12.500 4.500 4.500L19 7.500" />, close: <path d="m6 6 12 12M18 6 6 18" />,
  flag: <><path d="M6 21V4" /><path d="M6 5c5-3 7 3 12 0v8c-5 3-7-3-12 0" /></>,
  block: <><circle cx="12" cy="12" r="8.500" /><path d="M12 7.500v5M12 16h.01" /></>,
  link: <><path d="M10 14a4 4 0 0 0 6 .4l2.500-2.500a4 4 0 0 0-5.700-5.700L11.500 7.500" /><path d="M14 10a4 4 0 0 0-6-.4l-2.500 2.500a4 4 0 0 0 5.700 5.700l1.300-1.300" /></>,
  search: <><circle cx="11" cy="11" r="6.500" /><path d="m16 16 4 4" /></>,
  heart: <path d="M12 20s-7.500-4.400-7.500-10A4.300 4.300 0 0 1 12 7.300 4.300 4.300 0 0 1 19.500 10c0 5.600-7.500 10-7.500 10z" />,
  archive: <><rect x="3.500" y="4.500" width="17" height="4.500" rx="2" /><path d="M5 9v8a3 3 0 0 0 3 3h8a3 3 0 0 0 3-3V9M10 13h4" /></>,
  pin: <><path d="M9 4h6l-1 6 3 3H7l3-3z" /><path d="M12 13v7" /></>, reply: <><path d="M9 7 4 12l5 5" /><path d="M4.500 12H14c4 0 6 2 6 6" /></>,
  edit: <><path d="M5 19l1-4L16 5l3 3L9 18z" /><path d="M14 7l3 3" /></>, next: <path d="M5 12h13M13 7l5 5-5 5" />, back: <path d="M19 12H6M11 7l-5 5 5 5" />,
  swap: <path d="M7 4v13m0 0-3-3m3 3 3-3M17 20V7m0 0-3 3m3-3 3 3" />, up: <path d="M12 18V6M7 11l5-5 5 5" />, down: <path d="M12 6v12M7 13l5 5 5-5" />,
  history: <><path d="M4 12a8 8 0 1 0 2.500-5.800L4 8.500" /><path d="M4 4v4.500h4.500M12 8.500V12l3 1.500" /></>,
  fold: <path d="M6 12h12" />, hide: <path d="m6 9 6 6 6-6" />, open: <path d="M10 5H8a3 3 0 0 0-3 3v8a3 3 0 0 0 3 3h8a3 3 0 0 0 3-3v-2M14 5h5v5M19 5l-8 8" />,
  erase: <><path d="M9 6h9a2.500 2.500 0 0 1 2.500 2.500v7A2.500 2.500 0 0 1 18 18H9l-5.500-6z" /><path d="m12 10 4 4M16 10l-4 4" /></>,
  trash: <><path d="M4.500 7h15M10 11v5M14 11v5" /><path d="M6 7l1 11a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-11M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" /></>,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2.500" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></>,
  more: <><circle cx="6" cy="12" r="1.300" fill="currentColor" /><circle cx="12" cy="12" r="1.300" fill="currentColor" /><circle cx="18" cy="12" r="1.300" fill="currentColor" /></>,
  pause: <><circle cx="12" cy="12" r="8.500" /><path d="M10 9v6M14 9v6" /></>,
  undo: <><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></>,
  spark: <path d="M12 3.500l1.800 5.200 5.200 1.800-5.200 1.800L12 17.500l-1.800-5.200L5 10.500l5.200-1.800zM18.500 16l.7 1.800 1.800.7-1.800.7-.7 1.800-.7-1.800-1.800-.7 1.800-.7z" />,
  tag: <><path d="M3.500 12.200V5a1.500 1.500 0 0 1 1.500-1.500h7.200l8.300 8.300a1.500 1.500 0 0 1 0 2.100l-6.200 6.200a1.500 1.500 0 0 1-2.100 0z" /><circle cx="8" cy="8" r="1.300" fill="currentColor" /></>,
  device: <><rect x="3" y="5" width="18" height="11" rx="2.500" /><path d="M8.500 20h7M12 16v4" /></>,
};
export type IconName = keyof typeof ICONS;
export const Icon = ({ n, size = 20 }: { n: IconName; size?: number }) => (
  <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.700" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{ICONS[n]}</svg>
);
/** 品牌标识：一条路线通向终点 */
export function Mark({ size = 28 }: { size?: number }) {
  const g = useId();
  return (
    <svg className="mark" width={size} height={size} viewBox="0 0 64 64" aria-hidden>
      <defs><linearGradient id={g} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#8a6cff" /><stop offset="1" stopColor="#4f7bff" /></linearGradient></defs>
      <rect width="64" height="64" rx="19" fill={`url(#${g})`} />
      <path d="M14 42c11 0 12-15 23-15h8" stroke="#fff" strokeWidth="6.500" strokeLinecap="round" fill="none" />
      <circle cx="48" cy="27" r="5.500" fill="#ffd27a" />
      <path d="M14 50h16" stroke="#fff" strokeOpacity=".45" strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
}

/* ================= 文本与时间 ================= */
export function ago(ms: number) {
  const d = Date.now() - ms, m = Math.floor(d / 60_000);
  if (m < 1) return '刚刚';
  if (m < 60) return `${m} 分钟前`;
  if (m < 1440) return `${Math.floor(m / 60)} 小时前`;
  if (m < 1440 * 7) return `${Math.floor(m / 1440)} 天前`;
  return day(ms);
}
export const day = (ms: number) => new Date(ms).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' });
export const full = (ms: number) => new Date(ms).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
export const Time = ({ ms }: { ms: number }) => <time dateTime={new Date(ms).toISOString()} title={full(ms)}>{ago(ms)}</time>;
/** 字符串映射到固定色相：同一个人、同一个网站颜色始终一致 */
export const hue = (s: string) => { let h = 0; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; };
export const domainOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };

export const useUser = () => {
  const { users } = useOverview();
  return (id: number | null | undefined): User => users.find((u) => u.id === id) ?? { id: 0, name: '未知成员', avatar: 'nimbus' };
};
export function Person({ id, size = 24 }: { id: number; size?: number }) {
  const u = useUser()(id);
  return <span className="person"><Avatar id={u.avatar} size={size} /><span>{u.name}</span></span>;
}
/** 头像叠放：牵头人在最前 */
export function Faces({ ids, size = 26, lead }: { ids: number[]; size?: number; lead?: number }) {
  const user = useUser();
  const list = lead ? [lead, ...ids.filter((x) => x !== lead)] : ids;
  const names = list.map((x) => user(x).name);
  return <span className="faces" title={(lead ? '牵头：' : '') + names.join('、')} aria-label={(lead ? '牵头：' : '') + names.join('、')}>{list.map((x) => <span key={x} className="face"><Avatar id={user(x).avatar} size={size} /></span>)}</span>;
}

/* ================= 基础部件 ================= */
export function A({ to, children, className, onClick, ...rest }: { to: string; children: ReactNode; className?: string } & Record<string, any>) {
  return <a href={to} className={className} {...rest} onClick={(e) => { onClick?.(e); if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); go(to); }}>{children}</a>;
}
export function Dialog({ title, onClose, children, wide, busy, sub }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; busy?: boolean; sub?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const downOnBackdrop = useRef(false);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog ref={ref} className={'dialog' + (wide ? ' wide' : '')} aria-label={title}
      onCancel={(e) => { e.preventDefault(); if (!busy) onClose(); }}
      onPointerDown={(e) => { downOnBackdrop.current = e.target === ref.current; }}
      onClick={(e) => { if (e.target === ref.current && downOnBackdrop.current && !busy) onClose(); }}>
      <div className="dialog-body">
        <header className="dialog-head"><div><h2>{title}</h2>{sub && <p className="muted">{sub}</p>}</div><button type="button" className="icon-btn" aria-label="关闭" onClick={onClose}><Icon n="close" /></button></header>
        {children}
      </div>
    </dialog>
  );
}
export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return <label className="field"><span className="field-label">{label}</span>{children}{hint && <span className="field-hint">{hint}</span>}</label>;
}
export const ErrorNote = ({ e }: { e: Failure | null }) => (e ? <p className="error-note" role="alert"><Icon n="block" size={18} />{e.message}</p> : null);

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: [T, ReactNode][]; onChange: (v: T) => void; label: string }) {
  return <div className="segmented" role="group" aria-label={label}>{options.map(([v, t]) => <button type="button" key={v} aria-pressed={v === value} onClick={() => onChange(v)}>{t}</button>)}</div>;
}

/** 需要写一句原因的操作统一从这里走 */
export function ReasonDialog({ title, note, label, submit, min = 2, danger, placeholder, onSubmit, onClose }: {
  title: string; note?: ReactNode; label: string; submit: string; min?: number; danger?: boolean; placeholder?: string;
  onSubmit: (reason: string, post: (p: string, b?: unknown) => Promise<any>) => Promise<unknown>; onClose: () => void;
}) {
  const { run, busy, error } = useAction();
  const ref = useRef<HTMLTextAreaElement>(null);
  return (
    <Dialog title={title} onClose={onClose} busy={busy}>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        const v = ref.current!.value.trim();
        if (v.length < min) return ref.current!.focus();
        if ((await run((post) => onSubmit(v, post).then(() => true)))) onClose();
      }}>
        {note && <p className="muted">{note}</p>}
        <Field label={label}><textarea ref={ref} rows={3} maxLength={500} required={min > 0} minLength={min || undefined} placeholder={placeholder} autoFocus /></Field>
        <ErrorNote e={error} />
        <div className="actions"><button type="button" className="btn ghost" onClick={onClose}>取消</button><button className={'btn ' + (danger ? 'danger' : 'primary')} disabled={busy}>{busy ? '正在保存…' : submit}</button></div>
      </form>
    </Dialog>
  );
}

/** 空状态插画：几张轻轻叠放的卡片 */
export function Empty({ title, children, action, icon = 'home' }: { title: string; children?: ReactNode; action?: ReactNode; icon?: IconName }) {
  return (
    <div className="empty">
      <div className="empty-art" aria-hidden><span /><span /><span><Icon n={icon} size={26} /></span></div>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}
export const Loading = ({ label = '正在读取' }: { label?: string }) => (
  <div className="loading" role="status"><span className="sk" /><span className="sk" /><span className="sk short" /><span className="sr">{label}</span></div>
);

/* ================= 进度 ================= */
export const stageText = (p: Project) => {
  const g = p.progress;
  if (p.status === 'done') return '已完成';
  if (g.stage === 'unplanned') return '待规划';
  if (g.stage === 'awaiting') return '可以收尾';
  return `${g.percent}%`;
};
/** 数字从 0 滚到目标值；节能模式直接显示 */
export function useCountUp(target: number, ms = 800) {
  const [v, setV] = useState(() => (motionOK() ? 0 : target));
  const from = useRef(v);
  useEffect(() => {
    if (!motionOK()) { setV(target); return; }
    const start = performance.now(), a = from.current;
    let raf = 0;
    const step = (t: number) => {
      const k = motionOK() ? Math.min(1, (t - start) / ms) : 1, e = 1 - (1 - k) ** 3;
      const n = Math.round(a + (target - a) * e);
      setV(n); from.current = n;
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target]);
  return v;
}
/** 环形进度：主线卡片使用 */
export function Ring({ p, size = 76, stroke = 7 }: { p: Project; size?: number; stroke?: number }) {
  const pct = p.progress.percent ?? 0, n = useCountUp(pct);
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  return (
    <div className="ring" style={{ width: size, height: size } as CSSProperties} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={`${p.title} 进度 ${stageText(p)}`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} className="ring-track" strokeWidth={stroke} fill="none" />
        <circle cx={size / 2} cy={size / 2} r={r} className="ring-fill" strokeWidth={stroke} fill="none" strokeLinecap="round"
          style={{ '--c': c, strokeDasharray: c, strokeDashoffset: c * (1 - pct / 100) } as CSSProperties} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      </svg>
      <span className="ring-num">{p.progress.percent === null ? <small>待规划</small> : <>{n}<small>%</small></>}</span>
    </div>
  );
}
export function Bar({ p }: { p: Project }) {
  const pct = p.progress.percent;
  return (
    <div className={'bar' + (pct === null ? ' none' : '') + (p.progress.stage === 'awaiting' || p.status === 'done' ? ' full' : '')} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? 0} aria-label={`${p.title} 进度 ${stageText(p)}`}>
      <i style={{ width: `${pct ?? 0}%` }} />
    </div>
  );
}

/* ================= 动效小件 ================= */
/** 完成项目时的彩纸：纯 DOM，播放完即移除 */
export function celebrate(from?: DOMRect) {
  if (!motionOK()) return;
  const box = document.createElement('div');
  box.className = 'confetti';
  box.setAttribute('aria-hidden', 'true');
  document.body.append(box);
  const x = from ? from.left + from.width / 2 : innerWidth / 2, y = from ? from.top + from.height / 3 : innerHeight / 3;
  const colors = ['#7b6bff', '#4f7bff', '#ff8a5b', '#ffc94d', '#2fc6a8', '#ff6f9c'];
  for (let i = 0; i < 46; i++) {
    const el = document.createElement('i');
    el.style.background = colors[i % colors.length]!;
    el.style.left = x + 'px'; el.style.top = y + 'px';
    if (i % 3 === 0) el.style.borderRadius = '50%';
    box.append(el);
    const a = Math.random() * Math.PI * 2, d = 90 + Math.random() * 200;
    el.animate([
      { transform: 'translate(-50%,-50%) rotate(0) scale(1)', opacity: 1 },
      { transform: `translate(${Math.cos(a) * d}px, ${Math.sin(a) * d - 60}px) rotate(${Math.random() * 540}deg) scale(1)`, opacity: 1, offset: 0.6 },
      { transform: `translate(${Math.cos(a) * d * 1.1}px, ${Math.sin(a) * d + 160}px) rotate(${Math.random() * 720}deg) scale(.6)`, opacity: 0 },
    ], { duration: 1300 + Math.random() * 500, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'forwards' });
  }
  setTimeout(() => box.remove(), 2000);
}

/* ================= 轻提示 ================= */
let push: ((t: string) => void) | null = null;
export const toast = (t: string) => push?.(t);
export function Toasts() {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    push = (t) => {
      const el = document.createElement('div');
      el.className = 'toast';
      el.textContent = t;
      box.current?.replaceChildren(el);
      setTimeout(() => el.classList.add('out'), 3200);
      setTimeout(() => el.remove(), 3600);
    };
    return () => { push = null; };
  }, []);
  return <div ref={box} className="toasts" role="status" aria-live="polite" />;
}
/** 只渲染纯文本与 http(s) 链接，不解析 HTML */
export function Text({ children }: { children: string }) {
  return <>{children.split(/(https?:\/\/[^\s，。；、）)]+)/g).map((s, i) => (i % 2 ? <a key={i} href={s} target="_blank" rel="noopener noreferrer">{s}</a> : s))}</>;
}
