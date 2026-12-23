import { useCallback, useEffect, useRef, useState } from 'react';
import { type AuthState, Failure, api, applyAuth, logout, refreshAuth, useAction, useStore } from './api.ts';
import { ErrorNote, Field, Icon, Mark } from './ui.tsx';

/** 解锁与登录页只出现中性标识，不出现姓名、头像或任何项目内容 */
export function Gate({ compact }: { compact?: boolean }) {
  const auth = useStore((s) => s.auth), notice = useStore((s) => s.notice);
  return (
    <main className={'gate' + (compact ? ' compact' : '')}>
      <div className="gate-card">
        <div className="gate-mark"><Mark size={compact ? 44 : 60} /></div>
        {auth.state === 'boot' && <p className="muted">正在连接…</p>}
        {auth.state === 'offline' && <><h1>暂时连接不上</h1><p className="muted">请检查网络。恢复连接后会从服务器读取最新内容。</p><button className="btn primary" onClick={() => void refreshAuth()}>重新连接</button></>}
        {auth.state === 'anon' && <Login notice={notice} widget={compact} />}
        {auth.state === 'locked' && <Unlock key={String(auth.pin)} auth={auth} />}
        {auth.state === 'onboarding' && <Onboarding name={auth.name} />}
      </div>
    </main>
  );
}

function Login({ notice, widget }: { notice: string; widget?: boolean }) {
  const { run, busy, error } = useAction();
  return (
    <form className="stack gate-form" onSubmit={(e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      void run(async () => applyAuth(await api.post('/auth/login', { username: String(f.get('u')).trim(), password: f.get('p'), client: widget ? 'widget' : 'web' })));
    }}>
      <h1>登录</h1>
      {notice && !error && <p className="error-note" role="alert">{notice}</p>}
      <Field label="账号"><input name="u" autoComplete="username" autoCapitalize="none" spellCheck={false} required maxLength={60} /></Field>
      <Field label="密码"><input name="p" type="password" autoComplete="current-password" required maxLength={200} /></Field>
      <ErrorNote e={error} />
      <button className="btn primary block" disabled={busy}>{busy ? '正在验证…' : '登录'}</button>
    </form>
  );
}

export function PinPad({ onDone, disabled, shake, label }: { onDone: (pin: string) => void; disabled?: boolean; shake?: number; label: string }) {
  const [pin, setPin] = useState('');
  const cur = useRef('');
  const press = useCallback((k: string) => {
    if (disabled) return;
    const next = k === 'del' ? cur.current.slice(0, -1) : (cur.current + k).slice(0, 6);
    if (next === cur.current) return;
    cur.current = next;
    setPin(next);
    if (next.length === 6) onDone(next);
  }, [disabled, onDone]);
  useEffect(() => { cur.current = ''; setPin(''); }, [shake]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).matches?.('input, textarea')) return;
      if (/^\d$/.test(e.key)) { e.preventDefault(); press(e.key); }
      if (e.key === 'Backspace') { e.preventDefault(); press('del'); }
    };
    addEventListener('keydown', h);
    return () => removeEventListener('keydown', h);
  }, [press]);
  return (
    <div className="pin">
      <div key={shake} className={'pin-cells' + (shake ? ' shake' : '')} role="img" aria-label={`${label}，已输入 ${pin.length} 位`}>
        {Array.from({ length: 6 }, (_, i) => <span key={i} className={i < pin.length ? 'on' : i === pin.length && !disabled ? 'next' : ''} />)}
      </div>
      <div className="pin-keys">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((k) => <button type="button" key={k} disabled={disabled} onClick={() => press(k)}>{k}</button>)}
        <span /><button type="button" disabled={disabled} onClick={() => press('0')}>0</button>
        <button type="button" className="pin-del" disabled={disabled || !pin} aria-label="删除一位" onClick={() => press('del')}><Icon n="erase" size={24} /></button>
      </div>
    </div>
  );
}

function Unlock({ auth }: { auth: Extract<AuthState, { state: 'locked' }> }) {
  const [msg, setMsg] = useState('');
  const [shake, setShake] = useState(0);
  const [busy, setBusy] = useState(false);
  const [until, setUntil] = useState(() => Date.now() + auth.retry_in * 1000);
  const [, tick] = useState(0);
  const [pw, setPw] = useState(!auth.pin);
  const act = useAction();
  const left = Math.max(0, Math.ceil((until - Date.now()) / 1000));
  useEffect(() => {
    if (!left) return;
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [left > 0]);
  const submit = useCallback(async (pin: string) => {
    setBusy(true);
    setMsg('');
    try {
      applyAuth(await api.post('/auth/unlock', { pin }));
    } catch (e) {
      const f = e as Failure;
      setMsg(f.code === 'bad_pin' ? (f.info.left <= 5 ? `PIN 不正确，还可以尝试 ${f.info.left} 次` : 'PIN 不正确') : f.message);
      if (f.info?.retryIn) setUntil(Date.now() + f.info.retryIn * 1000);
      setShake((n) => n + 1);
    }
    setBusy(false);
  }, []);
  if (pw) {
    return (
      <form className="stack gate-form" onSubmit={(e) => {
        e.preventDefault();
        const password = new FormData(e.currentTarget).get('p');
        void act.run(async () => applyAuth(await api.post('/auth/unlock', { password })));
      }}>
        <h1>已锁定</h1>
        <Field label="账号密码"><input name="p" type="password" autoComplete="current-password" required autoFocus /></Field>
        <ErrorNote e={act.error} />
        <button className="btn primary block" disabled={act.busy}>解锁</button>
        {auth.pin && <button type="button" className="text-btn" onClick={() => setPw(false)}>改用 PIN</button>}
      </form>
    );
  }
  return (
    <div className="unlock">
      <h1 className="pin-title">输入 PIN</h1>
      <PinPad label="PIN" onDone={submit} disabled={busy || left > 0} shake={shake} />
      <p className="pin-msg" role="alert">{left > 0 ? `请等待 ${left > 90 ? Math.ceil(left / 60) + ' 分钟' : left + ' 秒'}后再试` : msg}</p>
      <div className="gate-links"><button type="button" className="text-btn" onClick={() => setPw(true)}>使用密码</button><button type="button" className="text-btn" onClick={() => void logout()}>退出登录</button></div>
    </div>
  );
}

function Onboarding({ name }: { name: string }) {
  const { run, busy, error } = useAction();
  const [mismatch, setMismatch] = useState(false);
  return (
    <form className="stack gate-form" onSubmit={(e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      if (f.get('n') !== f.get('n2')) return setMismatch(true);
      setMismatch(false);
      void run(async () => {
        const next = await api.post('/me/password', { current: f.get('c'), next: f.get('n') });
        setFresh(String(f.get('n')));
        applyAuth(next);
      });
    }}>
      <h1>{name}，先换成自己的密码</h1>
      <Field label="初始密码"><input name="c" type="password" autoComplete="current-password" required /></Field>
      <Field label="新密码" hint="至少 10 个字符"><input name="n" type="password" autoComplete="new-password" minLength={10} required /></Field>
      <Field label="再输入一次新密码"><input name="n2" type="password" autoComplete="new-password" minLength={10} required /></Field>
      {mismatch && <p className="error-note" role="alert">两次输入的新密码不一致</p>}
      <ErrorNote e={error} />
      <button className="btn primary block" disabled={busy}>保存并继续</button>
    </form>
  );
}

/** 刚设置的密码只在内存中保留到 PIN 设置完成，免去紧接着再输一次 */
let fresh = '';
const setFresh = (p: string) => { fresh = p; };
export const takeFresh = () => { const p = fresh; fresh = ''; return p; };

/** 设置 PIN：输入两次，再以账号密码确认身份 */
export function PinSetup({ onDone, password }: { onDone: () => void; password?: string }) {
  const [first, setFirst] = useState('');
  const [pin, setPin] = useState('');
  const [msg, setMsg] = useState('');
  const [shake, setShake] = useState(0);
  const { run, busy, error } = useAction();
  const save = (p: string, pw: string) => run(async () => { await api.post('/me/pin', { pin: p, password: pw }); await refreshAuth(); return true; }).then((ok) => {
    if (ok) onDone();
    else if (password) { setFirst(''); setPin(''); setShake((n) => n + 1); }
  });
  if (pin && !password) {
    return (
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(pin, String(new FormData(e.currentTarget).get('p'))); }}>
        <Field label="账号密码" hint="设置或更改 PIN 前需要确认是你本人"><input name="p" type="password" autoComplete="current-password" required autoFocus /></Field>
        <ErrorNote e={error} />
        <div className="actions"><button type="button" className="btn ghost" onClick={() => { setPin(''); setFirst(''); }}>重新输入 PIN</button><button className="btn primary" disabled={busy}>保存 PIN</button></div>
      </form>
    );
  }
  return (
    <div className="unlock">
      <p className="pin-title">{first ? '再输入一次' : '输入新的六位 PIN'}</p>
      <PinPad key={first ? 'b' : 'a'} label="新 PIN" shake={shake} disabled={busy} onDone={(p) => {
        if (!first) {
          if (new Set(p).size === 1 || '01234567890'.includes(p) || '09876543210'.includes(p)) { setMsg('请避免连号或重复数字'); return setShake((n) => n + 1); }
          setMsg('');
          return setFirst(p);
        }
        if (p !== first) { setMsg('两次输入不一致，请重新设置'); setFirst(''); return setShake((n) => n + 1); }
        setMsg('');
        setPin(p);
        if (password) void save(p, password);
      }} />
      <p className="pin-msg" role="alert">{error?.message ?? msg}</p>
    </div>
  );
}
