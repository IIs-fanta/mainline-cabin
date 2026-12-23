import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { type Failure, type Idea, api, go, loadOverview, refreshCards, useAction, useDraft, useOverview, useRemote } from './api.ts';
import { Avatar } from './avatars.tsx';
import { Thread } from './board.tsx';
import { A, Dialog, Empty, ErrorNote, Field, Icon, Loading, Segmented, Text, Time, toast, useUser } from './ui.tsx';

type Filter = 'open' | 'mine' | 'hot' | 'promoted' | 'archived';
const TINTS = 6;
const tint = (i: Idea) => (i.id * 7 + i.author_id) % TINTS;

export function Ideas({ openId }: { openId?: number }) {
  const o = useOverview();
  const { data, error, reload } = useRemote<Idea[]>('/ideas');
  const [filter, setFilter] = useState<Filter>('open');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<number | null>(openId ?? null);
  const [fresh, setFresh] = useState<number | null>(null);
  useEffect(() => { if (openId) setOpen(openId); }, [openId]);
  if (!data) return <div className="page">{error ? <p className="error-note">{error.message}</p> : <Loading />}</div>;
  const words = q.trim().toLowerCase();
  const list = data.filter((i) => {
    if (filter === 'open' && i.status !== 'open') return false;
    if (filter === 'mine' && (i.author_id !== o.me.id || i.status === 'archived')) return false;
    if (filter === 'hot' && (i.fans.length < 2 || i.status !== 'open')) return false;
    if (filter === 'promoted' && i.status !== 'promoted') return false;
    if (filter === 'archived' && i.status !== 'archived') return false;
    return !words || (i.title + i.body).toLowerCase().includes(words);
  });
  const cur = data.find((i) => i.id === open);
  return (
    <div className="page ideas">
      <header className="page-head rise"><div><h1>灵感库</h1><p className="muted">先记下来，不用马上做。三个人都想做的，再变成支线</p></div></header>
      <Capture onSaved={(i) => { setFresh(i.id); setFilter('open'); reload(); }} />
      <div className="toolbar rise" style={{ '--i': 1 } as CSSProperties}>
        <Segmented label="筛选灵感" value={filter} onChange={setFilter} options={[['open', '全部'], ['hot', <><Icon n="heart" size={15} />大家想做</>], ['mine', '我记的'], ['promoted', '已变成项目'], ['archived', '收起的']]} />
        <label className="search"><Icon n="search" size={18} /><input aria-label="搜索灵感" placeholder="搜索" value={q} onChange={(e) => setQ(e.target.value)} /></label>
      </div>
      {list.length ? (
        <div className="wall">
          {list.map((i, n) => <Sticky key={i.id} i={i} n={n} fresh={fresh === i.id} onOpen={() => setOpen(i.id)} onChange={reload} />)}
        </div>
      ) : <Empty title={words ? '没有找到' : filter === 'open' ? '灵感库还是空的' : '这里没有内容'} icon="bulb">{filter === 'open' && !words ? '在上面写下第一个想法吧。' : null}</Empty>}
      {cur && <IdeaDialog i={cur} onClose={() => { setOpen(null); if (openId) go('/ideas', true); }} onChange={reload} />}
    </div>
  );
}

/** 顶部速记：一行标题，回车即保存；需要时展开补充说明 */
function Capture({ onSaved }: { onSaved: (i: Idea) => void }) {
  const [d, setD, clear] = useDraft('idea-capture', { title: '', body: '' });
  const [more, setMore] = useState(false);
  const { run, busy, error } = useAction();
  const ref = useRef<HTMLInputElement>(null);
  const save = () => {
    if (d.title.trim().length < 2) return ref.current?.focus();
    void run(async (post) => {
      const i: Idea = await post('/ideas', { title: d.title, body: d.body, links: [] });
      clear(); setMore(false); onSaved(i); void loadOverview();
      toast('记下了');
      ref.current?.focus();
    });
  };
  return (
    <form className={'capture rise' + (more ? ' more' : '')} onSubmit={(e) => { e.preventDefault(); save(); }}>
      <span className="capture-ic"><Icon n="bulb" size={22} /></span>
      <div className="capture-main">
        <input ref={ref} aria-label="灵感" value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} maxLength={60} placeholder="有个想法……写一句，回车保存" />
        {more && <textarea aria-label="补充说明" value={d.body} onChange={(e) => setD({ ...d, body: e.target.value })} rows={3} maxLength={10000} placeholder="补充一点细节（可选）" autoFocus
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); } }} />}
        <ErrorNote e={error} />
      </div>
      <div className="capture-acts">
        {!more && <button type="button" className="btn ghost small" onClick={() => setMore(true)}>补充</button>}
        <button className="btn primary small" disabled={busy || d.title.trim().length < 2}>记下</button>
      </div>
    </form>
  );
}

function Sticky({ i, n, fresh, onOpen, onChange }: { i: Idea; n: number; fresh: boolean; onOpen: () => void; onChange: () => void }) {
  const user = useUser(), u = user(i.author_id);
  const [pop, setPop] = useState(0);
  const fav = async () => {
    setPop((x) => x + 1);
    try { await api.post(`/ideas/${i.id}/fav`, { fav: !i.fav }); onChange(); } catch (e) { toast((e as Failure).message); }
  };
  return (
    <article className={`sticky t${tint(i)} rise` + (fresh ? ' fresh' : '') + (i.status !== 'open' ? ' faded' : '')} style={{ '--i': Math.min(n, 12) } as CSSProperties}>
      <button className="sticky-open" onClick={onOpen} aria-label={`查看灵感：${i.title}`}>
        <h3>{i.title}</h3>
        {i.body && <p>{i.body}</p>}
      </button>
      {i.status === 'promoted' && i.project_id && <A to={`/projects/${i.project_id}`} className="sticky-flag"><Icon n="up" size={14} />已变成项目</A>}
      <footer>
        <span className="sticky-by"><Avatar id={u.avatar} size={22} /><Time ms={i.created_at} /></span>
        <span className="grow" />
        {i.comments > 0 && <span className="sticky-count"><Icon n="chat" size={15} />{i.comments}</span>}
        <button key={pop} className={'heart' + (i.fav ? ' on' : '') + (pop ? ' pop' : '')} aria-pressed={i.fav} aria-label={i.fav ? '取消想做' : '我也想做'} title={i.fans.length ? i.fans.map((f) => user(f).name).join('、') + ' 想做' : '我也想做'} onClick={() => void fav()}>
          <Icon n="heart" size={16} />{i.fans.length > 0 && <span>{i.fans.length}</span>}
        </button>
      </footer>
    </article>
  );
}

function IdeaDialog({ i, onClose, onChange }: { i: Idea; onClose: () => void; onChange: () => void }) {
  const o = useOverview(), user = useUser(), u = user(i.author_id);
  const [edit, setEdit] = useState(false);
  const { run, busy, error } = useAction();
  const mine = i.author_id === o.me.id;
  if (edit) return <IdeaEditor i={i} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); onChange(); }} />;
  return (
    <Dialog title={i.title} onClose={onClose} wide sub={<span className="person"><Avatar id={u.avatar} size={20} />{u.name} 记于 <Time ms={i.created_at} /></span>}>
      <div className={`idea-sheet t${tint(i)}`}>{i.body ? <p className="idea-body"><Text>{i.body}</Text></p> : <p className="muted">没有补充说明。</p>}</div>
      <div className="actions wrap">
        <button className={'btn ' + (i.fav ? 'soft on' : 'soft')} disabled={busy} onClick={() => void run(async (post) => { await post(`/ideas/${i.id}/fav`, { fav: !i.fav }); onChange(); })}><Icon n="heart" size={18} />{i.fav ? '我想做（已标记）' : '我也想做'}{i.fans.length > 0 && <small>{i.fans.map((f) => user(f).name).join('、')}</small>}</button>
        <span className="grow" />
        {mine && i.status !== 'promoted' && <button className="btn ghost" onClick={() => setEdit(true)}><Icon n="edit" size={18} />编辑</button>}
        {mine && i.status !== 'promoted' && <button className="btn ghost" disabled={busy} onClick={() => void run(async (post) => { await post(`/ideas/${i.id}/archive`, { archived: i.status !== 'archived' }); onChange(); toast(i.status === 'archived' ? '已取回' : '已收起'); onClose(); })}><Icon n="archive" size={18} />{i.status === 'archived' ? '取回' : '收起'}</button>}
        {i.status === 'promoted' && i.project_id
          ? <A to={`/projects/${i.project_id}`} className="btn primary"><Icon n="next" size={18} />查看项目</A>
          : <button className="btn primary" disabled={busy} onClick={() => void run(async (post) => { const p = await post(`/ideas/${i.id}/promote`); await refreshCards(); toast(`「${i.title}」变成了支线`); go(`/projects/${p.id}`); })}><Icon n="up" size={18} />变成支线</button>}
      </div>
      <ErrorNote e={error} />
      <h3 className="sec">讨论</h3>
      <Thread scope="idea" id={i.id} />
    </Dialog>
  );
}

function IdeaEditor({ i, onClose, onSaved }: { i: Idea; onClose: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState(i.title), [body, setBody] = useState(i.body);
  const { run, busy, error } = useAction();
  const clash: Idea | null = error?.code === 'conflict' ? error.info.current : null;
  const save = (version: number) => void run(async () => { await api.patch('/ideas/' + i.id, { version, title, body, links: i.links }); toast('已保存'); onSaved(); });
  return (
    <Dialog title="编辑灵感" onClose={onClose} busy={busy}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save(i.version); }}>
        <Field label="灵感"><input value={title} onChange={(e) => setTitle(e.target.value)} required minLength={2} maxLength={60} autoFocus /></Field>
        <Field label="补充说明"><textarea rows={6} value={body} onChange={(e) => setBody(e.target.value)} maxLength={10000} /></Field>
        {clash ? <div className="clash" role="alert"><p>刚刚在别处改过，最新内容：<b>{clash.title}</b></p><button type="button" className="btn primary small" onClick={() => save(clash.version)}>以我的内容保存</button></div> : <ErrorNote e={error} />}
        <div className="actions"><button type="button" className="btn ghost" onClick={onClose}>取消</button><button className="btn primary" disabled={busy}>保存</button></div>
      </form>
    </Dialog>
  );
}
