import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { type Failure, type Note, api, loadOverview, motionOK, useAction, useDraft, useOverview, useRemote } from './api.ts';
import { Avatar } from './avatars.tsx';
import { Dialog, Empty, ErrorNote, Field, Icon, Loading, Time, domainOf, hue, toast, useUser } from './ui.tsx';

export function Notes() {
  const { data, error, reload } = useRemote<Note[]>('/notes');
  const [tag, setTag] = useState('');
  const [q, setQ] = useState('');
  const [flash, setFlash] = useState<number | null>(null);
  const [edit, setEdit] = useState<Note | null>(null);
  useEffect(() => {
    if (!flash) return;
    document.getElementById(`note-${flash}`)?.scrollIntoView({ behavior: motionOK() ? 'smooth' : 'instant', block: 'center' });
    const t = setTimeout(() => setFlash(null), 2200);
    return () => clearTimeout(t);
  }, [flash]);
  if (!data) return <div className="page">{error ? <p className="error-note">{error.message}</p> : <Loading />}</div>;
  const tags = [...data.reduce((m, n) => (n.tag ? m.set(n.tag, (m.get(n.tag) ?? 0) + 1) : m), new Map<string, number>())].sort((a, b) => b[1] - a[1]);
  const words = q.trim().toLowerCase();
  const list = data.filter((n) => (!tag || n.tag === tag) && (!words || (n.title + n.body + n.url + n.tag).toLowerCase().includes(words)));
  return (
    <div className="page notes">
      <header className="page-head rise"><div><h1>知识库</h1><p className="muted">看到好的帖子、文档、工具，贴上链接写一句为什么值得看</p></div></header>
      <AddNote tags={tags.map(([t]) => t)} onSaved={(n) => { setTag(''); setQ(''); reload(); setFlash(n.id); }} onDuplicate={(id) => { setTag(''); setQ(''); setFlash(id); }} />
      <div className="toolbar rise" style={{ '--i': 1 } as CSSProperties}>
        <div className="tags" role="group" aria-label="按标签筛选">
          <button className="tag-chip" aria-pressed={!tag} onClick={() => setTag('')}>全部<span>{data.length}</span></button>
          {tags.map(([t, c]) => <button key={t} className="tag-chip" aria-pressed={tag === t} onClick={() => setTag(tag === t ? '' : t)} style={{ '--h': hue(t) } as CSSProperties}>#{t}<span>{c}</span></button>)}
        </div>
        <label className="search"><Icon n="search" size={18} /><input aria-label="搜索知识库" placeholder="搜索标题、说明、网址" value={q} onChange={(e) => setQ(e.target.value)} /></label>
      </div>
      {list.length ? (
        <div className="ngrid">{list.map((n, i) => <NoteCard key={n.id} n={n} i={i} flash={flash === n.id} onTag={setTag} onEdit={() => setEdit(n)} onChange={reload} />)}</div>
      ) : <Empty title={data.length ? '没有找到' : '还没有收藏'} icon="book">{data.length ? '换个关键词试试。' : '把第一条好内容贴进来吧。'}</Empty>}
      {edit && <NoteEditor n={edit} tags={tags.map(([t]) => t)} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
  );
}

function AddNote({ tags, onSaved, onDuplicate }: { tags: string[]; onSaved: (n: Note) => void; onDuplicate: (id: number) => void }) {
  const [d, setD, clear] = useDraft('note-new', { url: '', title: '', body: '', tag: '' });
  const { run, busy, error } = useAction();
  const ref = useRef<HTMLInputElement>(null);
  const open = d.url.trim().length > 0;
  const dup: Note | null = error?.code === 'duplicate' ? error.info.current : null;
  return (
    <form className={'add-note rise' + (open ? ' open' : '')} onSubmit={(e) => {
      e.preventDefault();
      void run(async (post) => { const n: Note = await post('/notes', d); clear(); onSaved(n); void loadOverview(); toast('收藏好了'); });
    }}>
      <div className="add-url"><Icon n="link" size={20} /><input ref={ref} aria-label="链接" value={d.url} onChange={(e) => setD({ ...d, url: e.target.value })} maxLength={800} placeholder="粘贴一个链接" inputMode="url" autoComplete="off" spellCheck={false} /></div>
      <div className="add-more" aria-hidden={!open}>
        <div className="add-more-in">
          <Field label="标题"><input value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} maxLength={120} placeholder="不写就显示网址" tabIndex={open ? 0 : -1} /></Field>
          <Field label="为什么值得看"><textarea rows={2} value={d.body} onChange={(e) => setD({ ...d, body: e.target.value })} maxLength={2000} placeholder="一两句说明，以后翻到时知道它好在哪" tabIndex={open ? 0 : -1} /></Field>
          <div className="add-foot">
            <label className="tag-input"><Icon n="tag" size={16} /><input aria-label="标签" list="note-tags" value={d.tag} onChange={(e) => setD({ ...d, tag: e.target.value })} maxLength={12} placeholder="标签" tabIndex={open ? 0 : -1} /></label>
            <datalist id="note-tags">{tags.map((t) => <option key={t} value={t} />)}</datalist>
            {tags.slice(0, 5).map((t) => <button type="button" key={t} className="tag-chip mini" aria-pressed={d.tag === t} tabIndex={open ? 0 : -1} onClick={() => setD({ ...d, tag: d.tag === t ? '' : t })} style={{ '--h': hue(t) } as CSSProperties}>#{t}</button>)}
            <span className="grow" />
            <button type="button" className="btn ghost small" tabIndex={open ? 0 : -1} onClick={() => { clear(); ref.current?.focus(); }}>清空</button>
            <button className="btn primary small" disabled={busy} tabIndex={open ? 0 : -1}>收藏</button>
          </div>
          {dup ? <p className="error-note" role="alert"><Icon n="block" size={18} />{error!.message}<button type="button" className="text-btn" onClick={() => onDuplicate(dup.id)}>去看看</button></p> : <ErrorNote e={error} />}
        </div>
      </div>
    </form>
  );
}

function NoteCard({ n, i, flash, onTag, onEdit, onChange }: { n: Note; i: number; flash: boolean; onTag: (t: string) => void; onEdit: () => void; onChange: () => void }) {
  const o = useOverview(), user = useUser(), u = user(n.author_id);
  const [sure, setSure] = useState(false);
  const domain = domainOf(n.url), mine = n.author_id === o.me.id;
  useEffect(() => { if (!sure) return; const t = setTimeout(() => setSure(false), 3000); return () => clearTimeout(t); }, [sure]);
  const del = async () => {
    if (!sure) return setSure(true);
    try { await api.del('/notes/' + n.id); onChange(); void loadOverview(); toast('已删除'); } catch (e) { toast((e as Failure).message); }
  };
  return (
    <article id={`note-${n.id}`} className={'ncard rise' + (flash ? ' flash' : '')} style={{ '--i': Math.min(i, 12), '--h': hue(domain) } as CSSProperties}>
      <header>
        <span className="favicon" aria-hidden>{domain.replace(/^[^a-z0-9一-龥]+/i, '').charAt(0).toUpperCase() || '#'}</span>
        <div className="ncard-head">
          <a className="ncard-title" href={n.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{n.title || n.url.replace(/^https?:\/\/(www\.)?/, '')}<Icon n="open" size={14} /></a>
          <span className="ncard-domain">{domain}</span>
        </div>
      </header>
      {n.body && <p className="ncard-body">{n.body}</p>}
      <footer>
        {n.tag && <button className="tag-chip mini" onClick={() => onTag(n.tag)} style={{ '--h': hue(n.tag) } as CSSProperties}>#{n.tag}</button>}
        <span className="ncard-by"><Avatar id={u.avatar} size={20} />{u.name} · <Time ms={n.created_at} /></span>
        <span className="grow" />
        <span className="ncard-tools">
          <button className="icon-btn small" aria-label="复制链接" title="复制链接" onClick={() => void navigator.clipboard?.writeText(n.url).then(() => toast('已复制链接'), () => toast('复制失败，请手动复制'))}><Icon n="copy" size={16} /></button>
          {mine && <button className="icon-btn small" aria-label="编辑" title="编辑" onClick={onEdit}><Icon n="edit" size={16} /></button>}
          {mine && <button className={'icon-btn small' + (sure ? ' danger' : '')} aria-label={sure ? '再点一次确认删除' : '删除'} title={sure ? '再点一次确认删除' : '删除'} onClick={() => void del()}><Icon n="trash" size={16} />{sure && <span className="sure">确认</span>}</button>}
        </span>
      </footer>
    </article>
  );
}

function NoteEditor({ n, tags, onClose, onSaved }: { n: Note; tags: string[]; onClose: () => void; onSaved: () => void }) {
  const [d, setD] = useState({ url: n.url, title: n.title, body: n.body, tag: n.tag });
  const { run, busy, error } = useAction();
  const clash: Note | null = error?.code === 'conflict' ? error.info.current : null;
  const save = (version: number) => void run(async () => { await api.patch('/notes/' + n.id, { ...d, version }); toast('已保存'); onSaved(); });
  return (
    <Dialog title="编辑收藏" onClose={onClose} busy={busy}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save(n.version); }}>
        <Field label="链接"><input value={d.url} onChange={(e) => setD({ ...d, url: e.target.value })} required maxLength={800} inputMode="url" /></Field>
        <Field label="标题"><input value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} maxLength={120} /></Field>
        <Field label="为什么值得看"><textarea rows={3} value={d.body} onChange={(e) => setD({ ...d, body: e.target.value })} maxLength={2000} /></Field>
        <Field label="标签"><input list="note-tags-edit" value={d.tag} onChange={(e) => setD({ ...d, tag: e.target.value })} maxLength={12} /></Field>
        <datalist id="note-tags-edit">{tags.map((t) => <option key={t} value={t} />)}</datalist>
        {clash ? <div className="clash" role="alert"><p>刚刚在别处改过，最新标题：<b>{clash.title || clash.url}</b></p><button type="button" className="btn primary small" onClick={() => save(clash.version)}>以我的内容保存</button></div> : <ErrorNote e={error} />}
        <div className="actions"><button type="button" className="btn ghost" onClick={onClose}>取消</button><button className="btn primary" disabled={busy}>保存</button></div>
      </form>
    </Dialog>
  );
}
