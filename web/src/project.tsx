import { useEffect, useRef, useState, type ReactNode } from 'react';
import { type Event, type Failure, type Kind, type Milestone, type Project, api, go, loadOverview, refreshCards, useAction, useDraft, useOverview, useRemote } from './api.ts';
import { Avatar } from './avatars.tsx';
import { Thread } from './board.tsx';
import { A, Bar, Dialog, Empty, ErrorNote, Faces, Field, Icon, Loading, ReasonDialog, Ring, Segmented, Text, Time, celebrate, domainOf, full, stageText, toast, useUser } from './ui.tsx';

const key = () => crypto.randomUUID().slice(0, 18);
export const mainsOf = (ps: Project[]) => ps.filter((p) => p.status === 'active' && p.kind === 'main').sort((a, b) => a.sort - b.sort || a.id - b.id);
export const sidesOf = (ps: Project[]) => ps.filter((p) => p.status === 'active' && p.kind === 'side').sort((a, b) => a.sort - b.sort || a.id - b.id);

/* ================= 项目流转：升为主线、换成支线、完成、搁置 ================= */
type Flow = 'promote' | 'demote' | 'complete' | 'drop' | 'edit' | 'new-main' | 'new-side';
export function useFlows(onChanged?: (p?: Project) => void) {
  const o = useOverview();
  const [f, setF] = useState<null | { t: Flow; p?: Project; at?: DOMRect }>(null);
  const close = () => setF(null);
  const after = async (p?: Project) => { await refreshCards(); onChanged?.(p); };
  const open = async (t: Flow, p?: Project, el?: Element | null) => {
    const at = el?.getBoundingClientRect();
    if (t === 'promote' && p && mainsOf(o.projects).length < o.limit) {
      try {
        const r = await api.post(`/projects/${p.id}/promote`, {}, key());
        await after(r);
        toast(`「${p.title}」升为主线`);
      } catch (e) { toast((e as Failure).message); }
      return;
    }
    if (t === 'new-main' && mainsOf(o.projects).length >= o.limit) t = 'new-side';
    setF({ t, p, at });
  };
  let node: ReactNode = null;
  if (f?.t === 'promote' && f.p) node = <PromoteDialog p={f.p} onClose={close} onDone={after} />;
  if (f?.t === 'demote' && f.p) node = <DemoteDialog p={f.p} onClose={close} onDone={after} />;
  if (f?.t === 'complete' && f.p) node = <CompleteDialog p={f.p} at={f.at} onClose={close} onDone={after} />;
  if (f?.t === 'drop' && f.p) {
    const p = f.p;
    node = <ReasonDialog title={`先放一放「${p.title}」？`} note="搁置后它会离开主线和支线，在「进度」页随时可以拿回来。" label="为什么先放一放（可选）" min={0} submit="搁置" danger onClose={close}
      onSubmit={async (reason, post) => { const r = await post(`/projects/${p.id}/drop`, { reason }); await after(r); toast(`已搁置「${p.title}」`); }} />;
  }
  if (f?.t === 'edit' && f.p) node = <ProjectEditor p={f.p} onClose={close} onSaved={(r) => void after(r)} />;
  if (f?.t === 'new-main' || f?.t === 'new-side') node = <ProjectEditor kind={f.t === 'new-main' ? 'main' : 'side'} onClose={close} onSaved={(r) => void after(r)} />;
  return { open, node };
}

/** 一组可选卡片（单选） */
function Picks({ items, value, onPick, none }: { items: Project[]; value: number | null; onPick: (id: number | null) => void; none?: string }) {
  return (
    <div className="picks" role="radiogroup">
      {items.map((p) => (
        <button type="button" role="radio" aria-checked={value === p.id} key={p.id} className="pick" onClick={() => onPick(p.id)}>
          <span className="pick-dot" />
          <span className="pick-main"><b>{p.title}</b><small>{p.next_action || p.summary || '还没写下一步'}</small></span>
          <span className="pick-num">{stageText(p)}</span>
        </button>
      ))}
      {none && <button type="button" role="radio" aria-checked={value === null} className="pick" onClick={() => onPick(null)}><span className="pick-dot" /><span className="pick-main"><b>{none}</b></span></button>}
    </div>
  );
}

function DemoteDialog({ p, onClose, onDone }: { p: Project; onClose: () => void; onDone: (p?: Project) => Promise<void> }) {
  const o = useOverview(), sides = sidesOf(o.projects);
  const [pick, setPick] = useState<number | null>(null);
  const [reason, setReason] = useDraft(`demote-${p.id}`, '');
  const { run, busy, error } = useAction();
  return (
    <Dialog title={`「${p.title}」遇到困难了？`} sub="把它换成支线，腾出主线位置。随时可以再换回来。" onClose={onClose} busy={busy}>
      <form className="stack" onSubmit={(e) => {
        e.preventDefault();
        void run(async (post) => {
          const r = await post(`/projects/${p.id}/demote`, { reason, replace_with_id: pick });
          setReason('');
          onClose();
          await onDone(r);
          toast(pick ? `「${sides.find((s) => s.id === pick)?.title}」接替成为主线` : `「${p.title}」换成了支线`);
        });
      }}>
        <Field label="卡在哪里"><textarea rows={2} maxLength={500} required minLength={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="例如：零件要等两周" autoFocus /></Field>
        {sides.length > 0 && <div className="field"><span className="field-label">让一条支线顶上</span><Picks items={sides} value={pick} onPick={setPick} none="先空着" /></div>}
        <ErrorNote e={error} />
        <div className="actions"><button type="button" className="btn ghost" onClick={onClose}>取消</button><button className="btn primary" disabled={busy || reason.trim().length < 2}><Icon n="swap" size={18} />{pick ? '对调' : '换成支线'}</button></div>
      </form>
    </Dialog>
  );
}

function PromoteDialog({ p, onClose, onDone }: { p: Project; onClose: () => void; onDone: (p?: Project) => Promise<void> }) {
  const o = useOverview(), mains = mainsOf(o.projects);
  const [pick, setPick] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const { run, busy, error } = useAction();
  return (
    <Dialog title={`主线已经有 ${o.limit} 条了`} sub={`要让「${p.title}」成为主线，选一条换成支线。`} onClose={onClose} busy={busy}>
      <form className="stack" onSubmit={(e) => {
        e.preventDefault();
        if (!pick) return;
        void run(async (post) => {
          const r = await post(`/projects/${p.id}/promote`, { swap_out_id: pick, reason });
          onClose();
          await onDone(r);
          toast(`「${p.title}」升为主线`);
        });
      }}>
        <div className="field"><span className="field-label">换下哪一条</span><Picks items={mains} value={pick} onPick={setPick} /></div>
        <Field label="为什么换下它"><textarea rows={2} maxLength={500} required minLength={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="例如：卡在供应商，先推进别的" /></Field>
        <ErrorNote e={error} />
        <div className="actions"><button type="button" className="btn ghost" onClick={onClose}>取消</button><button className="btn primary" disabled={busy || !pick || reason.trim().length < 2}><Icon n="swap" size={18} />对调</button></div>
      </form>
    </Dialog>
  );
}

function CompleteDialog({ p, at, onClose, onDone }: { p: Project; at?: DOMRect; onClose: () => void; onDone: (p?: Project) => Promise<void> }) {
  const [note, setNote] = useState('');
  const { run, busy, error } = useAction();
  const left = p.progress.count - p.progress.doneCount;
  return (
    <Dialog title={`「${p.title}」完成了？`} onClose={onClose} busy={busy}>
      <form className="stack" onSubmit={(e) => {
        e.preventDefault();
        void run(async (post) => {
          const r = await post(`/projects/${p.id}/complete`, { note });
          onClose();
          celebrate(at);
          await onDone(r);
          toast(`「${p.title}」完成，干得漂亮`);
        });
      }}>
        {left > 0 && <p className="warn-note"><Icon n="flag" size={18} />还有 {left} 个里程碑没勾选。确认已经达到终点了吗？</p>}
        {p.done_def && <div className="quote"><small>当初说好的完成标准</small><p>{p.done_def}</p></div>}
        <Field label="说说成果（可选）"><textarea rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="做成了什么，留个记录" autoFocus /></Field>
        <ErrorNote e={error} />
        <div className="actions"><button type="button" className="btn ghost" onClick={onClose}>再等等</button><button className="btn success" disabled={busy}><Icon n="check" size={18} />确认完成</button></div>
      </form>
    </Dialog>
  );
}

/* ================= 新建与编辑 ================= */
const FIELDS: [keyof Project, string][] = [['title', '名称'], ['summary', '一句话说明'], ['next_action', '下一步'], ['done_def', '怎样算完成'], ['lead_id', '牵头人']];

export function ProjectEditor({ p, kind: initKind = 'side', onClose, onSaved }: { p?: Project; kind?: Kind; onClose: () => void; onSaved: (p: Project) => void }) {
  const o = useOverview(), user = useUser();
  const full = mainsOf(o.projects).length >= o.limit;
  const [draft, setDraft, clearDraft] = useDraft(p ? `edit-${p.id}` : 'new-project', {
    title: p?.title ?? '', summary: p?.summary ?? '', next_action: p?.next_action ?? '', done_def: p?.done_def ?? '',
    lead_id: p?.lead_id ?? o.me.id, member_ids: p?.member_ids ?? [o.me.id], links: p?.links ?? [], kind: p?.kind ?? initKind, ms: [] as string[],
  });
  const set = (patch: Partial<typeof draft>) => setDraft({ ...draft, ...patch });
  const [ms, setMs] = useState('');
  const { run, busy, error, clear } = useAction();
  const clash: Project | null = error?.code === 'conflict' ? error.info.current : null;
  const save = (version?: number) => void run(async (post) => {
    const body = { title: draft.title, summary: draft.summary, next_action: draft.next_action, done_def: draft.done_def, lead_id: draft.lead_id, member_ids: draft.member_ids, links: draft.links.filter((l) => l.url.trim()) };
    const r: Project = p
      ? await api.patch('/projects/' + p.id, { ...body, version: version ?? p.version })
      : await post('/projects', { ...body, kind: draft.kind, milestones: [...draft.ms, ...(ms.trim() ? [ms.trim()] : [])].map((title) => ({ title })) });
    clearDraft();
    onClose();
    onSaved(r);
    toast(p ? '已保存' : `新建了${r.kind === 'main' ? '主线' : '支线'}「${r.title}」`);
  });
  return (
    <Dialog title={p ? '编辑项目' : draft.kind === 'main' ? '新建主线' : '新建支线'} onClose={onClose} busy={busy} wide>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save(); }}>
        {!p && <div className="field"><span className="field-label">放在哪里</span>
          <Segmented label="主线或支线" value={draft.kind} onChange={(k) => set({ kind: k })} options={[['main', '主线'], ['side', '支线']]} />
          {draft.kind === 'main' && full && <span className="field-hint warn">主线已满 {o.limit} 条，请先放进支线，之后再和某条主线对调</span>}
        </div>}
        <Field label="名称"><input value={draft.title} onChange={(e) => set({ title: e.target.value })} required minLength={2} maxLength={60} autoFocus={!p} placeholder="一个好记的名字" /></Field>
        <Field label="一句话说明"><input value={draft.summary} onChange={(e) => set({ summary: e.target.value })} maxLength={200} placeholder="它解决什么问题" /></Field>
        <Field label="下一步"><input value={draft.next_action} onChange={(e) => set({ next_action: e.target.value })} maxLength={300} placeholder="马上就能动手的一件小事" /></Field>
        {!p && <div className="field"><span className="field-label">里程碑</span>
          {draft.ms.length > 0 && <ol className="ms-draft">{draft.ms.map((m, i) => <li key={i}><span>{m}</span><button type="button" className="icon-btn small" aria-label={'移除 ' + m} onClick={() => set({ ms: draft.ms.filter((_, j) => j !== i) })}><Icon n="close" size={16} /></button></li>)}</ol>}
          <input value={ms} onChange={(e) => setMs(e.target.value)} maxLength={80} placeholder="写一个阶段性目标，回车添加" aria-label="新里程碑"
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (ms.trim()) { set({ ms: [...draft.ms, ms.trim()] }); setMs(''); } } }} />
          <span className="field-hint">进度按里程碑计算，可以之后再加</span>
        </div>}
        <Field label="怎样算完成"><textarea rows={2} value={draft.done_def} onChange={(e) => set({ done_def: e.target.value })} maxLength={2000} placeholder="达到什么样子就可以收尾" /></Field>
        <div className="field"><span className="field-label">牵头人与参与者</span>
          <div className="crew-pick">{o.users.map((u) => {
            const isLead = draft.lead_id === u.id, inIt = draft.member_ids.includes(u.id) || isLead;
            return <button type="button" key={u.id} className={'crew-chip' + (inIt ? ' on' : '') + (isLead ? ' lead' : '')} aria-pressed={inIt}
              onClick={() => set(isLead ? {} : { member_ids: inIt ? draft.member_ids.filter((x) => x !== u.id) : [...draft.member_ids, u.id] })}>
              <Avatar id={u.avatar} size={28} /><span>{u.name}</span>{isLead && <small>牵头</small>}
            </button>;
          })}</div>
          <select aria-label="牵头人" value={draft.lead_id} onChange={(e) => set({ lead_id: Number(e.target.value), member_ids: [...new Set([...draft.member_ids, Number(e.target.value)])] })}>
            {o.users.map((u) => <option key={u.id} value={u.id}>{u.name} 牵头</option>)}
          </select>
        </div>
        {p && <div className="field"><span className="field-label">相关链接</span>
          {draft.links.map((l, i) => (
            <div className="link-row" key={i}>
              <input aria-label="链接名称" placeholder="名称" value={l.label} maxLength={60} onChange={(e) => set({ links: draft.links.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
              <input aria-label="链接地址" placeholder="https://" value={l.url} maxLength={600} onChange={(e) => set({ links: draft.links.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)) })} />
              <button type="button" className="icon-btn" aria-label="移除链接" onClick={() => set({ links: draft.links.filter((_, j) => j !== i) })}><Icon n="close" size={18} /></button>
            </div>
          ))}
          <button type="button" className="btn ghost small" onClick={() => set({ links: [...draft.links, { label: '', url: '' }] })}><Icon n="plus" size={16} />添加链接</button>
        </div>}
        {clash ? (
          <div className="clash" role="alert">
            <p><b>其他成员刚刚更新过这个项目</b>，对照一下再决定：</p>
            <dl>{FIELDS.filter(([k]) => String(clash[k]) !== String(draft[k as keyof typeof draft] ?? p?.[k])).map(([k, label]) => (
              <div key={k}><dt>{label}</dt><dd><small>对方</small>{k === 'lead_id' ? user(clash.lead_id).name : String(clash[k] || '（空）')}</dd><dd><small>我的</small>{k === 'lead_id' ? user(draft.lead_id).name : String(draft[k as keyof typeof draft] || '（空）')}</dd></div>
            ))}</dl>
            <div className="actions"><button type="button" className="btn ghost small" onClick={() => { clear(); clearDraft(); onClose(); }}>放弃我的修改</button><button type="button" className="btn primary small" disabled={busy} onClick={() => save(clash.version)}>以我的内容保存</button></div>
          </div>
        ) : <ErrorNote e={error} />}
        <div className="actions sticky"><button type="button" className="btn ghost" onClick={onClose}>取消</button><button className="btn primary" disabled={busy || draft.title.trim().length < 2}>{busy ? '正在保存…' : p ? '保存' : '创建'}</button></div>
      </form>
    </Dialog>
  );
}

/* ================= 里程碑清单 ================= */
export function Milestones({ p, onChange, compact }: { p: Project; onChange?: (p: Project) => void; compact?: boolean }) {
  const [over, setOver] = useState<Record<number, boolean>>({});
  const [just, setJust] = useState<number | null>(null);
  const [adding, setAdding] = useState('');
  const [editing, setEditing] = useState<number | null>(null);
  const live = p.status === 'active';
  const done = (m: Milestone) => over[m.id] ?? m.done;
  useEffect(() => { setOver((o) => Object.fromEntries(Object.entries(o).filter(([id, v]) => p.milestones.find((m) => m.id === Number(id))?.done !== v))); }, [p]);
  const apply = async (fn: () => Promise<Project>) => {
    try { const r = await fn(); onChange?.(r); void loadOverview(); return r; } catch (e) { toast((e as Failure).message); setOver({}); }
  };
  const toggle = (m: Milestone) => {
    const next = !done(m);
    setOver({ ...over, [m.id]: next });
    if (next) setJust(m.id);
    void apply(() => api.patch('/milestones/' + m.id, { version: m.version, done: next })).then((r) => {
      if (r && next && r.progress.stage === 'awaiting') toast(`「${p.title}」的里程碑全部完成，可以收尾了`);
    });
  };
  const doneCount = p.milestones.filter(done).length;
  return (
    <div className={'milestones' + (compact ? ' compact' : '')}>
      {!p.milestones.length && <p className="muted small-note">还没有里程碑。拆成几个阶段，进度会更清楚。</p>}
      <ol>
        {p.milestones.map((m, i) => (
          <li key={m.id} className={(done(m) ? 'done' : '') + (just === m.id ? ' just' : '')}>
            <button type="button" className="check" role="checkbox" aria-checked={done(m)} aria-label={m.title} disabled={!live} onClick={() => toggle(m)}>
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden><path d="m5 12.500 4.500 4.500L19 7.500" /></svg>
            </button>
            {editing === m.id ? (
              <input className="ms-edit" defaultValue={m.title} autoFocus maxLength={80} aria-label="里程碑名称"
                onBlur={(e) => { setEditing(null); const v = e.target.value.trim(); if (v && v !== m.title) void apply(() => api.patch('/milestones/' + m.id, { version: m.version, title: v })); }}
                onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setEditing(null); }} />
            ) : <span className="ms-title" onDoubleClick={() => live && !compact && setEditing(m.id)}>{m.title}{m.weight > 1 && <em title={`权重 ${m.weight}`}>×{m.weight}</em>}</span>}
            {done(m) && m.done_by && !compact && <span className="ms-by"><Time ms={m.done_at!} /></span>}
            {live && !compact && editing !== m.id && (
              <span className="ms-tools">
                <button type="button" className="icon-btn small" aria-label="改名" onClick={() => setEditing(m.id)}><Icon n="edit" size={16} /></button>
                <button type="button" className="icon-btn small" aria-label="加大权重" title="这一步更重要" onClick={() => void apply(() => api.patch('/milestones/' + m.id, { version: m.version, weight: m.weight >= 3 ? 1 : m.weight + 1 }))}><b className="w-tag">×{m.weight >= 3 ? 1 : m.weight + 1}</b></button>
                <button type="button" className="icon-btn small" aria-label="上移" disabled={i === 0} onClick={() => void apply(() => api.post(`/milestones/${m.id}/move`, { dir: 'up' }))}><Icon n="up" size={16} /></button>
                <button type="button" className="icon-btn small" aria-label="删除里程碑" onClick={() => void apply(() => api.post(`/milestones/${m.id}/cancel`))}><Icon n="trash" size={16} /></button>
              </span>
            )}
          </li>
        ))}
      </ol>
      {live && !compact && (
        <form className="ms-add" onSubmit={(e) => { e.preventDefault(); const t = adding.trim(); if (!t) return; setAdding(''); void apply(() => api.post(`/projects/${p.id}/milestones`, { title: t }, key())); }}>
          <Icon n="plus" size={18} /><input value={adding} onChange={(e) => setAdding(e.target.value)} maxLength={80} placeholder="加一个里程碑，回车保存" aria-label="新里程碑" />
        </form>
      )}
      {compact && p.milestones.length > 0 && <p className="ms-sum">{doneCount}/{p.milestones.length} 个里程碑</p>}
    </div>
  );
}

/** 就地编辑一行文字（下一步、卡点） */
export function InlineText({ p, field, label, placeholder, onSaved, tone }: { p: Project; field: 'next_action' | 'blocker'; label: string; placeholder: string; onSaved: (p: Project) => void; tone?: string }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState(p[field]);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!edit) setV(p[field]); }, [p, edit]);
  const save = async () => {
    setEdit(false);
    if (v.trim() === p[field]) return;
    try { onSaved(await api.patch('/projects/' + p.id, { version: p.version, [field]: v })); void loadOverview(); toast('已更新'); }
    catch (e) { toast((e as Failure).code === 'conflict' ? '刚刚有人更新过，已刷新为最新内容' : (e as Failure).message); setV(p[field]); void loadOverview(); }
  };
  const live = p.status === 'active';
  return (
    <div className={'inline-text ' + (tone ?? '') + (p[field] ? '' : ' blank')}>
      <span className="inline-label">{label}</span>
      {edit ? (
        <input ref={ref} value={v} onChange={(e) => setV(e.target.value)} maxLength={field === 'blocker' ? 500 : 300} autoFocus placeholder={placeholder} aria-label={label}
          onBlur={() => void save()} onKeyDown={(e) => { if (e.key === 'Enter') ref.current?.blur(); if (e.key === 'Escape') { setV(p[field]); setEdit(false); } }} />
      ) : (
        <button type="button" className="inline-value" disabled={!live} onClick={() => setEdit(true)}>{p[field] || <span className="muted">{placeholder}</span>}{live && <Icon n="edit" size={15} />}</button>
      )}
    </div>
  );
}

/* ================= 项目详情页 ================= */
type Detail = { project: Project; events: Event[]; idea: { id: number; title: string } | null };

export function KindBadge({ p, index }: { p: Project; index?: number }) {
  if (p.status === 'done') return <span className="badge done"><Icon n="check" size={14} />已完成</span>;
  if (p.status === 'dropped') return <span className="badge dropped"><Icon n="pause" size={14} />已搁置</span>;
  return p.kind === 'main' ? <span className="badge main">主线{index ? ` ${index}` : ''}</span> : <span className="badge side">支线</span>;
}

export function ProjectPage({ id }: { id: number }) {
  const o = useOverview(), user = useUser();
  const { data, error, set, reload } = useRemote<Detail>(`/projects/${id}`);
  const flows = useFlows(() => reload());
  const [tab, setTab] = useState<'talk' | 'log'>('talk');
  const { run, busy } = useAction();
  if (!data) return <div className="page">{error ? <Empty title={error.status === 404 ? '这个项目不存在' : '暂时打不开'} action={<A to="/" className="btn ghost">回到主线</A>}>{error.message}</Empty> : <Loading />}</div>;
  const p = data.project;
  const update = (np: Project) => set({ ...data, project: np });
  const index = p.kind === 'main' && p.status === 'active' ? mainsOf(o.projects).findIndex((x) => x.id === p.id) + 1 : 0;
  const live = p.status === 'active';
  return (
    <div className={`page detail tone-${index || (p.kind === 'side' ? 's' : 'x')}`}>
      <A to={p.status === 'active' ? '/' : '/progress'} className="back"><Icon n="back" size={18} />{p.status === 'active' ? '主线' : '进度'}</A>
      <header className="detail-head rise">
        <div className="detail-title">
          <KindBadge p={p} index={index} />
          <h1>{p.title}</h1>
          {p.summary && <p className="lead-text">{p.summary}</p>}
          <div className="detail-meta"><Faces ids={p.member_ids} lead={p.lead_id} size={28} /><span>{user(p.lead_id).name} 牵头</span><span className="dot" /><span>更新于 <Time ms={p.updated_at} /></span></div>
        </div>
        <Ring p={p} size={108} stroke={9} />
      </header>
      <div className="detail-acts rise" style={{ '--i': 1 } as any}>
        <A to={`/projects/${p.id}/map`} className="btn ghost"><Icon n="map" size={18} />思路图</A>
        {live && p.kind === 'side' && <button className="btn primary" onClick={(e) => void flows.open('promote', p, e.currentTarget)}><Icon n="up" size={18} />升为主线</button>}
        {live && p.kind === 'main' && <button className="btn soft" onClick={() => void flows.open('demote', p)}><Icon n="swap" size={18} />换成支线</button>}
        {live && <button className={'btn ' + (p.progress.stage === 'awaiting' ? 'success' : 'soft')} onClick={(e) => void flows.open('complete', p, e.currentTarget)}><Icon n="check" size={18} />完成</button>}
        {live && <button className="btn ghost" onClick={() => void flows.open('edit', p)}><Icon n="edit" size={18} />编辑</button>}
        {live && <button className="btn ghost" onClick={() => void flows.open('drop', p)}><Icon n="pause" size={18} />搁置</button>}
        {!live && <button className="btn primary" disabled={busy} onClick={() => void run(async (post) => { const r = await post(`/projects/${p.id}/reopen`, { reason: '' }); update(r); await refreshCards(); toast(`「${p.title}」回到了支线`); })}><Icon n="undo" size={18} />重新拿回来</button>}
      </div>
      {p.status === 'done' && p.accept_note && <div className="quote ok rise"><small>完成记录 · {p.done_at && full(p.done_at)}</small><p>{p.accept_note}</p></div>}
      {p.status === 'dropped' && p.status_reason && <div className="quote rise"><small>搁置原因</small><p>{p.status_reason}</p></div>}
      <div className="detail-grid">
        <section className="card pad rise" style={{ '--i': 2 } as any}>
          <h2 className="sec">里程碑<span className="sec-count">{p.progress.doneCount}/{p.progress.count}</span></h2>
          <Bar p={p} />
          <Milestones p={p} onChange={update} />
        </section>
        <section className="card pad rise stack" style={{ '--i': 3 } as any}>
          <InlineText p={p} field="next_action" label="下一步" placeholder="写下马上能做的一件事" onSaved={update} tone="next" />
          <InlineText p={p} field="blocker" label="卡点" placeholder="没有卡点" onSaved={update} tone="block" />
          {p.done_def && <div className="kv"><span className="inline-label">怎样算完成</span><p>{p.done_def}</p></div>}
          {p.links.length > 0 && <div className="kv"><span className="inline-label">相关链接</span><ul className="links">{p.links.map((l, i) => <li key={i}><a href={l.url} target="_blank" rel="noopener noreferrer"><Icon n="link" size={16} />{l.label}<small>{domainOf(l.url)}</small></a></li>)}</ul></div>}
          {data.idea && <div className="kv"><span className="inline-label">来自灵感</span><A to={`/ideas/${data.idea.id}`} className="text-link"><Icon n="bulb" size={16} />{data.idea.title}</A></div>}
        </section>
      </div>
      <section className="card pad rise" style={{ '--i': 4 } as any}>
        <Segmented label="讨论与动态" value={tab} onChange={setTab} options={[['talk', '讨论'], ['log', '动态']]} />
        {tab === 'talk' ? <Thread scope="project" id={p.id} /> : <Log events={data.events} />}
      </section>
      {flows.node}
    </div>
  );
}

export function Log({ events }: { events: Event[] }) {
  const user = useUser();
  if (!events.length) return <p className="muted">还没有动态。</p>;
  return (
    <ol className="log">
      {events.map((e) => (
        <li key={e.id} className={'log-' + e.action}>
          <Avatar id={user(e.actor_id).avatar} size={26} />
          <div><p><b>{user(e.actor_id).name}</b> {e.summary}</p>{e.reason && <p className="log-reason"><Text>{e.reason}</Text></p>}<small><Time ms={e.created_at} /></small></div>
        </li>
      ))}
    </ol>
  );
}

/** 未使用 go 的跳转（例如卡片整体可点） */
export const openProject = (id: number) => go(`/projects/${id}`);
