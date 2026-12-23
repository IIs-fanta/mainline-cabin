import { useEffect, useRef, useState } from 'react';
import { type Message, api, loadOverview, useAction, useDraft, useOverview, useRemote } from './api.ts';
import { Avatar } from './avatars.tsx';
import { A, Dialog, Empty, ErrorNote, Icon, Loading, Segmented, Text, Time, full, toast, useUser } from './ui.tsx';

type Page = { pinned: Message[]; items: Message[]; more: boolean };
type Scope = 'all' | 'board' | 'project' | 'idea';

export function Board() {
  const o = useOverview();
  const [filter, setFilter] = useState<'all' | 'board'>('all');
  const [readTo] = useState(o.me.last_read_id);
  const latest = o.messages[0]?.id ?? 0;
  // 打开留言板即视为已读；「新」标记在本次浏览期间保留
  useEffect(() => {
    if (latest > o.me.last_read_id && !document.hidden) api.post('/messages/read', { last_id: latest }).then(() => loadOverview(), () => {});
  }, [latest]);
  return (
    <div className="page narrow">
      <header className="page-head rise"><div><h1>留言板</h1><p className="muted">进展、问题、决定，三个人都能看到</p></div><Segmented label="留言范围" value={filter} onChange={setFilter} options={[['all', '全部'], ['board', '只看团队留言']]} /></header>
      <Thread scope={filter} readTo={readTo} />
    </div>
  );
}

/** 留言串：全局留言板、项目讨论与灵感讨论共用 */
export function Thread({ scope, id, readTo }: { scope: Scope; id?: number; readTo?: number }) {
  const [older, setOlder] = useState<Message[]>([]);
  const [more, setMore] = useState<boolean | null>(null);
  const { run, busy } = useAction();
  const { data, error, reload } = useRemote<Page>(`/messages?scope=${scope}${id ? `&id=${id}` : ''}`);
  useEffect(() => { setOlder([]); setMore(null); }, [scope, id]);
  if (!data) return error ? <p className="error-note">{error.message}</p> : <Loading />;
  const seen = new Set(data.items.map((m) => m.id));
  const items = [...data.items, ...older.filter((m) => !seen.has(m.id))];
  const pins = new Set(data.pinned.map((m) => m.id));
  return (
    <div className="thread">
      <Composer scope={scope} id={id} onSent={reload} />
      {data.pinned.map((m) => <Post key={'p' + m.id} m={m} scope={scope} readTo={readTo} onChange={reload} />)}
      {items.filter((m) => !pins.has(m.id)).map((m) => <Post key={m.id} m={m} scope={scope} readTo={readTo} onChange={reload} />)}
      {!items.length && !pins.size && <Empty title="还没有留言" icon="chat">{scope === 'project' ? '进展、疑问和决定都可以记在这里。' : scope === 'idea' ? '补充一点看法，或者问一个问题。' : '写下第一条，另外两位登录后就能看到。'}</Empty>}
      {(more ?? data.more) && <button className="btn ghost" disabled={busy} onClick={() => void run(async () => {
        const last = items.at(-1)!.id;
        const r: Page = await api.get(`/messages?scope=${scope}${id ? `&id=${id}` : ''}&before=${last}`);
        setOlder([...older, ...r.items]); setMore(r.more);
      })}>查看更早的留言</button>}
    </div>
  );
}

function Composer({ scope, id, parent, onSent, onCancel }: { scope: Scope; id?: number; parent?: number; onSent: () => void; onCancel?: () => void }) {
  const o = useOverview();
  const [body, setBody, clear] = useDraft(`msg-${scope}-${id ?? ''}-${parent ?? ''}`, '');
  const [ref, setRef] = useState('');
  const { run, busy, error } = useAction();
  const [ideas, setIdeas] = useState<{ id: number; title: string }[]>([]);
  const board = scope === 'all' || scope === 'board';
  const send = () => {
    if (!body.trim()) return;
    void run(async (post) => {
      const [kind, rid] = ref.split(':');
      await post('/messages', {
        body, scope: board ? 'board' : scope, parent_id: parent ?? null,
        project_id: scope === 'project' ? id : kind === 'p' ? Number(rid) : null, idea_id: scope === 'idea' ? id : kind === 'i' ? Number(rid) : null,
      });
      clear(); setRef(''); onSent(); onCancel?.();
    });
  };
  return (
    <form className={'composer' + (parent ? ' reply' : '')} onSubmit={(e) => { e.preventDefault(); send(); }}>
      <textarea aria-label={parent ? '回复内容' : '留言内容'} rows={parent ? 2 : 3} maxLength={4000} placeholder={parent ? '写下回复' : board ? '同步进展，或者留个问题' : '参与讨论'} value={body} onChange={(e) => setBody(e.target.value)} autoFocus={!!parent}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } }} />
      <div className="composer-foot">
        {board && !parent && (
          <select aria-label="引用项目或灵感" value={ref} onChange={(e) => setRef(e.target.value)} onFocus={() => { if (!ideas.length) api.get('/ideas').then((l) => setIdeas(l.filter((i: any) => i.status === 'open')), () => {}); }}>
            <option value="">不引用</option>
            <optgroup label="项目">{o.projects.filter((p) => p.status === 'active').map((p) => <option key={p.id} value={`p:${p.id}`}>{p.title}</option>)}</optgroup>
            <optgroup label="灵感">{(ideas.length ? ideas : o.idea_titles).map((i) => <option key={i.id} value={`i:${i.id}`}>{i.title}</option>)}</optgroup>
          </select>
        )}
        <span className="composer-hint">Ctrl + Enter 发送</span>
        {onCancel && <button type="button" className="btn ghost small" onClick={onCancel}>取消</button>}
        <button className="btn primary small" disabled={busy || !body.trim()}>{busy ? '正在发送…' : parent ? '回复' : '发送'}</button>
      </div>
      <ErrorNote e={error} />
    </form>
  );
}

function Post({ m, scope, readTo, onChange, reply }: { m: Message; scope: Scope; readTo?: number; onChange: () => void; reply?: boolean }) {
  const o = useOverview(), user = useUser(), u = user(m.author_id);
  const [mode, setMode] = useState<null | 'edit' | 'reply' | 'history'>(null);
  const { run, busy, error } = useAction();
  const ta = useRef<HTMLTextAreaElement>(null);
  const project = o.projects.find((p) => p.id === m.project_id);
  const showRef = scope === 'all' || scope === 'board';
  const isNew = readTo !== undefined && m.id > readTo && m.author_id !== o.me.id;
  const clash: Message | null = error?.code === 'conflict' ? error.info.current : null;
  const save = (version: number) => run(async () => { await api.patch('/messages/' + m.id, { version, body: ta.current!.value }); setMode(null); onChange(); });
  return (
    <article className={'post' + (m.pinned ? ' pinned' : '') + (reply ? ' is-reply' : '')} id={`m${m.id}`}>
      <Avatar id={u.avatar} size={reply ? 30 : 40} />
      <div className="post-main">
        <header><b>{u.name}</b><Time ms={m.created_at} />{m.edited_at && <button className="text-btn faint" onClick={() => setMode('history')}>已编辑</button>}{m.pinned && <span className="chip plain"><Icon n="pin" size={14} />置顶</span>}{isNew && <span className="badge">新</span>}</header>
        {mode === 'edit' ? (
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(m.version); }}>
            <textarea ref={ta} aria-label="编辑留言" rows={3} maxLength={4000} defaultValue={m.body} autoFocus required />
            {clash ? <div className="clash" role="alert"><p>这条留言在别处更新过，最新内容：{clash.body}</p><button type="button" className="btn small primary" disabled={busy} onClick={() => void save(clash.version)}>以我的内容保存</button></div> : <ErrorNote e={error} />}
            <div className="actions"><button type="button" className="btn ghost small" onClick={() => setMode(null)}>取消</button><button className="btn primary small" disabled={busy}>保存</button></div>
          </form>
        ) : <p className="post-body"><Text>{m.body}</Text></p>}
        {showRef && (project || m.idea_id) && !reply && <p className="post-ref">{project && <A to={`/projects/${project.id}`}><Icon n="flag" size={16} />{project.title}</A>}{m.idea_id && <A to={`/ideas/${m.idea_id}`}><Icon n="bulb" size={16} />{o.idea_titles.find((i) => i.id === m.idea_id)?.title ?? '查看灵感'}</A>}</p>}
        {mode !== 'edit' && <footer>
          {!reply && <button className="text-btn" onClick={() => setMode('reply')}><Icon n="reply" size={16} />回复</button>}
          {m.author_id === o.me.id && <button className="text-btn" onClick={() => setMode('edit')}><Icon n="edit" size={16} />编辑</button>}
          {!reply && <button className="text-btn" disabled={busy} onClick={() => void run(async (post) => { await post(`/messages/${m.id}/pin`, { pinned: !m.pinned }); toast(m.pinned ? '已取消置顶' : '已置顶'); onChange(); })}><Icon n="pin" size={16} />{m.pinned ? '取消置顶' : '置顶'}</button>}
        </footer>}
        {m.replies?.map((r) => <Post key={r.id} m={r} scope={scope} readTo={readTo} onChange={onChange} reply />)}
        {mode === 'reply' && <Composer scope={m.scope} id={m.project_id ?? m.idea_id ?? undefined} parent={m.id} onSent={onChange} onCancel={() => setMode(null)} />}
      </div>
      {mode === 'history' && <MessageHistory m={m} onClose={() => setMode(null)} />}
    </article>
  );
}
function MessageHistory({ m, onClose }: { m: Message; onClose: () => void }) {
  const { data } = useRemote<{ body: string; created_at: number }[]>(`/messages/${m.id}/history`);
  return <Dialog title="留言历史" onClose={onClose}><ol className="history">
    <li><p className="post-body"><Text>{m.body}</Text></p><small>当前版本，{full(m.edited_at ?? m.created_at)}</small></li>
    {data?.map((h, i) => <li key={i}><p className="post-body"><Text>{h.body}</Text></p><small>{full(h.created_at)}</small></li>)}
  </ol></Dialog>;
}
