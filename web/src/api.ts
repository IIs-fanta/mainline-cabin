import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';

/* ================= 数据类型 ================= */
export type Status = 'active' | 'done' | 'dropped';
export type Kind = 'main' | 'side';
export interface User { id: number; name: string; avatar: string }
export interface Link { label: string; url: string }
export interface Milestone { id: number; project_id: number; title: string; weight: number; sort: number; done: boolean; done_at: number | null; done_by: number | null; version: number }
export interface Progress { percent: number | null; doneWeight: number; totalWeight: number; doneCount: number; count: number; stage: 'unplanned' | 'progress' | 'awaiting' | 'done' }
export interface Project {
  id: number; title: string; summary: string; kind: Kind; status: Status; lead_id: number; done_def: string; next_action: string; blocker: string;
  links: Link[]; status_reason: string; accept_note: string; sort: number; version: number; created_by: number; created_at: number; updated_at: number;
  status_at: number; done_at: number | null; member_ids: number[]; milestones: Milestone[]; progress: Progress;
}
export interface Event { id: number; actor_id: number; entity: string; entity_id: number; action: string; summary: string; reason: string; detail: any; created_at: number }
export interface Message { id: number; scope: 'board' | 'project' | 'idea'; author_id: number; body: string; project_id: number | null; idea_id: number | null; parent_id: number | null; pinned: boolean; version: number; created_at: number; edited_at: number | null; replies?: Message[] }
export interface Idea { id: number; title: string; body: string; links: Link[]; author_id: number; status: 'open' | 'promoted' | 'archived'; project_id: number | null; version: number; created_at: number; updated_at: number; fav: boolean; fans: number[]; comments: number }
export interface Note { id: number; url: string; title: string; body: string; tag: string; author_id: number; version: number; created_at: number; updated_at: number }
export interface Overview {
  server_time: number; me: User & { username: string; has_pin: boolean; auto_lock_min: number; last_read_id: number }; users: User[]; limit: number;
  projects: Project[]; unread: number; messages: Message[]; idea_titles: { id: number; title: string }[]; idea_count: number; note_count: number;
}
export type AuthState =
  | { state: 'boot' } | { state: 'offline' } | { state: 'anon' }
  | { state: 'locked'; csrf: string; pin: boolean; left: number; retry_in: number }
  | { state: 'onboarding'; csrf: string; name: string }
  | { state: 'ready'; csrf: string; auto_lock_min: number; has_pin: boolean };

/* ================= 全局状态：只存在内存里，锁定时清空 ================= */
interface Store { auth: AuthState; overview: Overview | null; rev: number; online: boolean; notice: string }
let store: Store = { auth: { state: 'boot' }, overview: null, rev: 0, online: true, notice: '' };
const subs = new Set<() => void>();
const set = (p: Partial<Store>) => {
  store = { ...store, ...p };
  subs.forEach((f) => f());
};
export const useStore = <T,>(pick: (s: Store) => T): T => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => pick(store));
export const useOverview = () => useStore((s) => s.overview)!;
export const getAuth = () => store.auth;

/* ================= 请求 ================= */
export class Failure extends Error {
  status: number; code: string; info: any;
  constructor(status: number, code: string, message: string, info: any = {}) {
    super(message);
    this.status = status; this.code = code; this.info = info;
  }
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function request(method: string, path: string, body?: unknown, o: { passive?: boolean; key?: string } = {}): Promise<any> {
  const auth = store.auth as any;
  // 读取与带标识的写入可以安全重试；其余写入失败时交给用户决定
  const tries = method === 'GET' || o.key ? 3 : 1;
  for (let i = 0; ; i++) {
    let res: Response;
    try {
      res = await fetch('/api' + path, {
        method, credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(20_000),
        headers: {
          ...(method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-CSRF': auth.csrf ?? '' }),
          ...(o.passive ? { 'X-Passive': '1' } : {}), ...(o.key ? { 'Idempotency-Key': o.key } : {}),
        },
        body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
      });
    } catch {
      if (i + 1 < tries) { await wait(400 * 2 ** i); continue; }
      set({ online: false });
      throw new Failure(0, 'offline', method === 'GET' ? '网络未连接，暂时无法读取' : '网络未连接，内容还没有保存。填写的内容已保留，恢复后可再次提交');
    }
    if (res.status >= 502 && res.status <= 504 && i + 1 < tries) { await wait(400 * 2 ** i); continue; }
    if (!store.online) set({ online: true });
    const data = await res.json().catch(() => null);
    if (res.ok) return data;
    const e = data?.error ?? { code: 'internal', message: '服务器暂时没有响应，请稍后再试' };
    if (e.code === 'locked') void refreshAuth();
    if (e.code === 'anon' && store.auth.state !== 'anon') enter({ state: 'anon' }, e.message);
    if (e.code === 'csrf') void refreshAuth();
    throw new Failure(res.status, e.code, e.message, e);
  }
}
export const api = {
  get: (p: string, passive = false) => request('GET', p, undefined, { passive }),
  post: (p: string, b?: unknown, key?: string) => request('POST', p, b, { key }),
  patch: (p: string, b?: unknown) => request('PATCH', p, b),
  put: (p: string, b: unknown) => request('PUT', p, b),
  del: (p: string) => request('DELETE', p),
};

/* ================= 会话与实时同步 ================= */
let stream: EventSource | null = null;
export const drafts = new Map<string, any>();

function enter(auth: AuthState, notice = '') {
  const was = store.auth.state;
  if (auth.state === 'ready') {
    set({ auth, notice: '' });
    if (was !== 'ready') { void loadOverview(false); connect(); }
    return;
  }
  stream?.close();
  stream = null;
  if (auth.state === 'anon') drafts.clear();
  // 离开已解锁状态时立即丢弃内存中的业务数据，而不是用界面遮住
  set({ auth, overview: null, notice });
}
export const applyAuth = (a: AuthState) => enter(a);
export async function refreshAuth() {
  try { enter(await request('GET', '/auth/state', undefined, { passive: true })); }
  catch { if (store.auth.state === 'boot' || store.auth.state === 'offline') set({ auth: { state: 'offline' } }); }
}
export async function lock() {
  const pending = api.post('/auth/lock');
  if (store.auth.state === 'ready') set({ auth: { state: 'locked', csrf: store.auth.csrf, pin: store.auth.has_pin, left: 10, retry_in: 0 }, overview: null });
  stream?.close();
  stream = null;
  try { enter(await pending); } catch { /* 断网时本机已清空，服务器会按闲置时间自行锁定 */ }
}
export async function logout() {
  try { await api.post('/auth/logout'); } finally { enter({ state: 'anon' }); }
}

let loading: Promise<void> | null = null, again = false;
export function loadOverview(passive = true): Promise<void> {
  if (loading) { again = true; return loading; }
  loading = (async () => {
    try {
      const o = await api.get('/overview', passive);
      if (store.auth.state === 'ready') set({ overview: o });
    } catch { /* 失败原因由状态栏呈现 */ } finally {
      loading = null;
      if (again) { again = false; void loadOverview(); }
    }
  })();
  return loading;
}
let bumpTimer = 0;
function bump() {
  clearTimeout(bumpTimer);
  bumpTimer = window.setTimeout(() => { set({ rev: store.rev + 1 }); void loadOverview(); }, 120);
}
function connect() {
  stream?.close();
  const es = (stream = new EventSource('/api/stream'));
  let opened = false;
  es.addEventListener('open', () => {
    if (!store.online) set({ online: true });
    if (opened) bump(); // 断线重连后补一次同步
    opened = true;
  });
  es.addEventListener('change', bump);
  es.addEventListener('locked', () => { es.close(); void refreshAuth(); });
  es.addEventListener('anon', () => { es.close(); enter({ state: 'anon' }, '登录已失效，请重新登录'); });
  es.addEventListener('error', () => {
    if (es !== stream) return;
    set({ online: false });
    if (es.readyState === EventSource.CLOSED) setTimeout(() => { if (es === stream && store.auth.state === 'ready') { void refreshAuth(); connect(); } }, 5000);
  });
}

/* 闲置锁定：真实操作才算活动 */
let lastTouch = Date.now(), lastPing = Date.now();
const touched = () => {
  lastTouch = Date.now();
  if (store.auth.state === 'ready' && lastTouch - lastPing > 50_000) {
    lastPing = lastTouch;
    api.get('/me/ping').catch(() => {});
  }
};
for (const e of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) addEventListener(e, touched, { passive: true });
setInterval(() => {
  if (store.auth.state === 'ready' && Date.now() - lastTouch > store.auth.auto_lock_min * 60_000) void lock();
}, 5_000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden || store.auth.state !== 'ready') return;
  if (Date.now() - lastTouch > store.auth.auto_lock_min * 60_000) void lock();
  else void refreshAuth().then(() => store.auth.state === 'ready' && bump());
});
addEventListener('online', () => { void refreshAuth(); if (store.auth.state === 'ready') connect(); });
addEventListener('offline', () => set({ online: false }));

/* ================= Hooks ================= */
/** 读取一份远端数据；其他成员更新后自动刷新 */
export function useRemote<T>(path: string | null) {
  const rev = useStore((s) => s.rev);
  const [st, setSt] = useState<{ path: string | null; data: T | null; error: Failure | null }>({ path: null, data: null, error: null });
  const [tick, setTick] = useState(0);
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (!path) return;
    let live = true;
    const passive = seen.current === path;
    seen.current = path;
    api.get(path, passive).then((data) => live && setSt({ path, data, error: null }), (error) => live && setSt((s) => ({ path, data: s.path === path ? s.data : null, error })));
    return () => { live = false; };
  }, [path, rev, tick]);
  const fresh = st.path === path;
  return { data: fresh ? st.data : null, error: fresh ? st.error : null, reload: () => setTick((t) => t + 1), set: (data: T) => setSt({ path, data, error: null }) };
}

const hash = (s: string) => {
  let a = 5381, b = 52711;
  for (let i = 0; i < s.length; i++) { a = (a * 33) ^ s.charCodeAt(i); b = (b * 31) ^ s.charCodeAt(i); }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
};
const newKey = () => crypto.randomUUID().slice(0, 13);
/** 提交动作：防重复点击；内容相同的重试使用同一标识，服务器只执行一次 */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Failure | null>(null);
  const base = useRef(newKey());
  const running = useRef(false);
  const run = async <T,>(fn: (post: (path: string, body?: unknown) => Promise<any>) => Promise<T>): Promise<T | undefined> => {
    if (running.current) return;
    running.current = true;
    setBusy(true); setError(null);
    try {
      const out = await fn((path, body) => api.post(path, body, `${base.current}-${hash(path + JSON.stringify(body ?? {}))}`));
      base.current = newKey();
      return out;
    } catch (e) {
      setError(e instanceof Failure ? e : new Failure(0, 'client', '操作没有完成，请重试'));
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return { run, busy, error, clear: () => setError(null) };
}

/** 草稿留在内存：自动锁定后重新解锁，写到一半的内容仍在 */
export function useDraft<T>(key: string, init: T): [T, (v: T) => void, () => void] {
  const [v, setV] = useState<T>(() => drafts.get(key) ?? init);
  return [v, (n) => { drafts.set(key, n); setV(n); }, () => { drafts.delete(key); setV(init); }];
}

/* ================= 路由与动效 ================= */
/* 动画开关统一写在 html[data-motion]，样式和脚本都只看它：
   默认始终播放（不跟随系统的「减少动画」），只有打开节能显示时关闭。 */
export function applyMotion() {
  const root = document.documentElement;
  root.dataset.motion = root.dataset.lite === '1' ? 'off' : 'on';
}
export const motionOK = () => document.documentElement.dataset.motion !== 'off' && 'startViewTransition' in document;

/** 用视图过渡包住一次界面更新：kind = cards 时卡片会平滑移动到新位置 */
export async function animate(update: () => void, kind: 'page' | 'cards' = 'page') {
  if (!motionOK()) return update();
  const root = document.documentElement;
  root.dataset.vt = kind;
  try {
    const vt = document.startViewTransition(() => flushSync(update));
    vt.ready.catch(() => {}); // 被打断（如窗口尺寸变化）时不当作错误
    await vt.finished;
  } catch { /* 过渡被打断时界面已经是新的 */ } finally {
    if (root.dataset.vt === kind) delete root.dataset.vt;
  }
}
/** 先取回最新数据，再用卡片动画呈现变化（主线与支线对调等） */
export async function refreshCards() {
  try {
    const o = await api.get('/overview');
    if (store.auth.state === 'ready') await animate(() => set({ overview: o }), 'cards');
  } catch { void loadOverview(); }
}

const paths = new Set<() => void>();
const notify = () => paths.forEach((f) => f());
export const usePath = () => useSyncExternalStore((f) => (paths.add(f), () => paths.delete(f)), () => location.pathname);
export function go(to: string, replace = false) {
  if (to === location.pathname + location.search) return;
  void animate(() => {
    history[replace ? 'replaceState' : 'pushState'](null, '', to);
    notify();
  });
}
addEventListener('popstate', () => void animate(notify));
