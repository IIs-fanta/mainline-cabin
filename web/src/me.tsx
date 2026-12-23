import { useState } from 'react';
import { api, applyMotion, loadOverview, logout, useAction, useOverview, useRemote } from './api.ts';
import { AVATARS, Avatar } from './avatars.tsx';
import { PinSetup } from './auth.tsx';
import { Dialog, ErrorNote, Field, Icon, Time, toast } from './ui.tsx';

type Device = { id: number; client: string; label: string; created_at: number; last_active: number; locked: number; current: boolean };
export const setLite = (on: boolean) => {
  localStorage.setItem('lite', on ? '1' : '0');
  document.documentElement.dataset.lite = on ? '1' : '0';
  applyMotion();
};

export function Me() {
  const { me } = useOverview();
  const [dlg, setDlg] = useState<null | 'pin' | 'password'>(null);
  const [lite, setL] = useState(document.documentElement.dataset.lite === '1');
  const { run, busy, error } = useAction();
  const devices = useRemote<Device[]>('/me/sessions');
  const save = (body: object, done: string) => run(async () => { await api.patch('/me', body); await loadOverview(); toast(done); });
  return (
    <div className="page narrow">
      <header className="page-head rise"><div><h1>我的</h1></div></header>
      <section className="me-head"><Avatar id={me.avatar} size={112} /><div><h2 className="big">{me.name}</h2><p className="muted">账号 {me.username}，形象是「{AVATARS.find((a) => a.id === me.avatar)?.name}」</p></div></section>
      <section><h2 className="sec">选一个形象</h2>
        <div className="avatar-grid" role="radiogroup" aria-label="头像">{AVATARS.map((a) => (
          <button key={a.id} role="radio" aria-checked={a.id === me.avatar} disabled={busy} onClick={() => void save({ avatar: a.id }, `换成了「${a.name}」`)}><Avatar id={a.id} size={64} /><b>{a.name}</b><small>{a.note}</small></button>
        ))}</div>
      </section>
      <section className="settings"><h2 className="sec">解锁与安全</h2>
        <div className="setting"><div><b>六位 PIN</b><small>{me.has_pin ? '用于在已登录的设备上快速解锁' : '还没有设置，锁定后需要输入账号密码'}</small></div><button className="btn soft small" onClick={() => setDlg('pin')}>{me.has_pin ? '更改' : '设置'}</button></div>
        <div className="setting"><div><b>自动锁定</b><small>一段时间没有操作后锁定，对网页和桌面组件都有效</small></div>
          <select aria-label="自动锁定时间" value={me.auto_lock_min} onChange={(e) => void save({ auto_lock_min: Number(e.target.value) }, '已更新')}>{[...new Set([1, 5, 15, 30, 60, 120, me.auto_lock_min])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{m} 分钟</option>)}</select></div>
        <div className="setting"><div><b>账号密码</b><small>更改后，其他设备需要重新登录</small></div><button className="btn soft small" onClick={() => setDlg('password')}>更改</button></div>
        <div className="setting"><div><b>节能显示</b><small>关闭动画与特效，适合旧电脑或省电时使用，只影响这台设备</small></div><button className="switch" role="switch" aria-checked={lite} aria-label="节能显示" onClick={() => { setLite(!lite); setL(!lite); }}><i /></button></div>
        <ErrorNote e={error} />
      </section>
      <section className="settings"><h2 className="sec">登录中的设备</h2>
        {devices.data?.map((d) => <div className="setting" key={d.id}><div><b>{d.label}</b><small>{d.current ? '当前设备' : <>最近使用 <Time ms={d.last_active} />{d.locked ? '，已锁定' : ''}</>}</small></div>{!d.current && <button className="btn ghost small" disabled={busy} onClick={() => void run(async () => { await api.del('/me/sessions/' + d.id); devices.reload(); toast('已让这台设备退出'); })}>退出</button>}</div>)}
        <button className="btn ghost" onClick={() => void logout()}>退出登录</button>
      </section>
      {dlg === 'pin' && <Dialog title={me.has_pin ? '更改 PIN' : '设置 PIN'} onClose={() => setDlg(null)}><PinSetup onDone={() => { setDlg(null); void loadOverview(); toast('PIN 已保存'); }} /></Dialog>}
      {dlg === 'password' && <PasswordDialog onClose={() => setDlg(null)} />}
    </div>
  );
}

function PasswordDialog({ onClose }: { onClose: () => void }) {
  const { run, busy, error } = useAction();
  const [bad, setBad] = useState(false);
  return (
    <Dialog title="更改密码" onClose={onClose} busy={busy}>
      <form className="stack" onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        if (f.get('n') !== f.get('n2')) return setBad(true);
        setBad(false);
        void run(async () => { await api.post('/me/password', { current: f.get('c'), next: f.get('n') }); toast('密码已更改，其他设备已退出'); onClose(); });
      }}>
        <Field label="当前密码"><input name="c" type="password" autoComplete="current-password" required autoFocus /></Field>
        <Field label="新密码" hint="至少 10 个字符"><input name="n" type="password" autoComplete="new-password" minLength={10} required /></Field>
        <Field label="再输入一次新密码"><input name="n2" type="password" autoComplete="new-password" minLength={10} required /></Field>
        {bad && <p className="error-note" role="alert"><Icon n="block" size={18} />两次输入的新密码不一致</p>}
        <ErrorNote e={error} />
        <div className="actions"><button type="button" className="btn ghost" onClick={onClose}>取消</button><button className="btn primary" disabled={busy}>保存</button></div>
      </form>
    </Dialog>
  );
}
