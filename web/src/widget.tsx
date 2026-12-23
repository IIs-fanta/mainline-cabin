import { useEffect, useRef } from 'react';
import { lock, useOverview, useStore } from './api.ts';
import { Avatar } from './avatars.tsx';
import { Gate } from './auth.tsx';
import { Bar, Icon, Loading, Mark, stageText, useUser } from './ui.tsx';
import { mainsOf, sidesOf } from './project.tsx';

/** 桌面组件外壳提供的窄接口；在普通浏览器中打开时不存在 */
interface Shell { fold(): void; hide(): void; locked(): void; open(path: string): void }
const shell = (window as any).cabinShell as Shell | undefined;
const open = (path: string) => (shell ? shell.open(path) : window.open(path, '_blank', 'noopener'));

export function Widget() {
  const auth = useStore((s) => s.auth), o = useStore((s) => s.overview);
  const was = useRef(auth.state);
  useEffect(() => {
    // 从可用变为锁定：通知外壳销毁本窗口，只留下中性图标
    if (was.current === 'ready' && (auth.state === 'locked' || auth.state === 'anon')) shell?.locked();
    was.current = auth.state;
  }, [auth.state]);
  return (
    <div className="widget">
      <header className="widget-bar">
        <Mark size={22} /><span className="grow" />
        {auth.state === 'ready' && <button className="icon-btn" aria-label="锁定" title="锁定" onClick={() => void lock()}><Icon n="lock" size={18} /></button>}
        <button className="icon-btn" aria-label="折叠" title="折叠" onClick={() => shell?.fold()}><Icon n="fold" size={18} /></button>
        <button className="icon-btn" aria-label="隐藏到托盘" title="隐藏到托盘" onClick={() => shell?.hide()}><Icon n="hide" size={18} /></button>
      </header>
      {auth.state !== 'ready' ? <Gate compact /> : o ? <WidgetBody /> : <Loading />}
    </div>
  );
}

function WidgetBody() {
  const o = useOverview(), user = useUser();
  const mains = mainsOf(o.projects);
  const involved = (ids: number[]) => ids.includes(o.me.id);
  const mine = [...mains.filter((p) => involved(p.member_ids)), ...sidesOf(o.projects).filter((p) => involved(p.member_ids)).slice(0, 3)];
  const fresh = o.messages.filter((m) => m.id > o.me.last_read_id && m.author_id !== o.me.id).slice(0, 3);
  return (
    <div className="widget-body">
      <p className="widget-title">我的下一步</p>
      {mine.length ? mine.map((p) => {
        const n = mains.indexOf(p) + 1;
        return (
          <button key={p.id} className={'w-proj ' + (n ? `tone-${n}` : 'side')} onClick={() => open(`/projects/${p.id}`)}>
            <span className="w-head"><span className="w-tag">{n ? `主线 ${n}` : '支线'}</span><b>{p.title}</b><em>{stageText(p)}</em></span>
            <Bar p={p} />
            <span className={'w-next' + (p.blocker ? ' block' : '')}><Icon n={p.blocker ? 'block' : 'next'} size={15} />{p.blocker || p.next_action || '还没写下一步'}</span>
          </button>
        );
      }) : <p className="muted">现在没有你参与的项目。</p>}
      {o.unread > 0 && (
        <button className="w-msgs" onClick={() => open('/board')}>
          <span className="w-head"><b>留言</b><em>{o.unread} 条未读</em></span>
          {fresh.map((m) => <span key={m.id} className="w-msg"><Avatar id={user(m.author_id).avatar} size={22} /><span>{m.body}</span></span>)}
        </button>
      )}
      <button className="btn soft block" onClick={() => open('/')}><Icon n="open" size={18} />打开完整页面</button>
    </div>
  );
}
