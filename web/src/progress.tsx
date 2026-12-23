import { useState, type CSSProperties } from 'react';
import { type Event, type Project, api, refreshCards, useAction, useOverview, useRemote } from './api.ts';
import { Avatar } from './avatars.tsx';
import { A, Bar, Empty, Icon, Loading, Text, Time, day, stageText, toast, useCountUp, useUser } from './ui.tsx';
import { KindBadge, Milestones, mainsOf, sidesOf } from './project.tsx';
import { weekStart } from './home.tsx';

type Feed = { items: Event[]; more: boolean };

export function ProgressPage() {
  const o = useOverview();
  const mains = mainsOf(o.projects), sides = sidesOf(o.projects);
  const since = weekStart();
  const all = o.projects.flatMap((p) => p.milestones);
  const done = o.projects.filter((p) => p.status === 'done').sort((a, b) => (b.done_at ?? 0) - (a.done_at ?? 0));
  const dropped = o.projects.filter((p) => p.status === 'dropped').sort((a, b) => b.status_at - a.status_at);
  return (
    <div className="page progress">
      <header className="page-head rise"><div><h1>进度</h1><p className="muted">每条线走到哪了，这周做成了什么</p></div></header>
      <div className="kpis">
        <Kpi i={0} label="本周达成的里程碑" value={all.filter((m) => m.done && (m.done_at ?? 0) >= since).length} />
        <Kpi i={1} label="本周完成的项目" value={done.filter((p) => (p.done_at ?? 0) >= since).length} />
        <Kpi i={2} label="正在推进" value={mains.length + sides.length} note={`主线 ${mains.length} · 支线 ${sides.length}`} />
        <Kpi i={3} label="累计完成" value={done.length} note="个项目" />
      </div>
      <div className="progress-grid">
        <div className="stack">
          <section className="card pad rise" style={{ '--i': 2 } as CSSProperties}>
            <h2 className="sec">主线</h2>
            {mains.length ? <ul className="meters">{mains.map((p, i) => <MeterRow key={p.id} p={p} tone={i + 1} open />)}</ul> : <p className="muted">还没有主线。</p>}
          </section>
          <section className="card pad rise" style={{ '--i': 3 } as CSSProperties}>
            <h2 className="sec">支线<span className="sec-count">{sides.length}</span></h2>
            {sides.length ? <ul className="meters">{sides.map((p) => <MeterRow key={p.id} p={p} />)}</ul> : <p className="muted">没有支线。</p>}
          </section>
          {(done.length > 0 || dropped.length > 0) && <Finished done={done} dropped={dropped} />}
        </div>
        <section className="card pad rise timeline-card" style={{ '--i': 4 } as CSSProperties}>
          <h2 className="sec">动态</h2>
          <Timeline />
        </section>
      </div>
    </div>
  );
}

function Kpi({ label, value, note, i }: { label: string; value: number; note?: string; i: number }) {
  const n = useCountUp(value);
  return <div className="kpi rise" style={{ '--i': i } as CSSProperties}><span className="kpi-label">{label}</span><b className="kpi-value">{n}</b>{note && <span className="kpi-note">{note}</span>}</div>;
}

function MeterRow({ p, tone, open: initOpen }: { p: Project; tone?: number; open?: boolean }) {
  const [open, setOpen] = useState(!!initOpen);
  return (
    <li className={'meter' + (tone ? ` tone-${tone}` : '') + (open ? ' open' : '')}>
      <div className="meter-row">
        <A to={`/projects/${p.id}`} className="meter-name">{p.title}</A>
        <Bar p={p} />
        <span className="meter-num">{stageText(p)}</span>
        <button className="icon-btn small" aria-expanded={open} aria-label={(open ? '收起' : '展开') + `「${p.title}」的里程碑`} onClick={() => setOpen(!open)}><Icon n="hide" size={18} /></button>
      </div>
      {open && <div className="meter-ms"><Milestones p={p} compact /></div>}
    </li>
  );
}

function Finished({ done, dropped }: { done: Project[]; dropped: Project[] }) {
  const { run, busy } = useAction();
  const back = (p: Project) => void run(async (post) => { await post(`/projects/${p.id}/reopen`, { reason: '' }); await refreshCards(); toast(`「${p.title}」回到了支线`); });
  return (
    <section className="card pad rise" style={{ '--i': 5 } as CSSProperties}>
      <h2 className="sec">已完成<span className="sec-count">{done.length}</span></h2>
      {done.length ? <ul className="done-list">{done.map((p) => (
        <li key={p.id}><span className="done-mark"><Icon n="check" size={16} /></span><A to={`/projects/${p.id}`}><b>{p.title}</b>{p.accept_note && <small>{p.accept_note}</small>}</A><span className="muted">{p.done_at && day(p.done_at)}</span></li>
      ))}</ul> : <p className="muted">还没有完成的项目，加油。</p>}
      {dropped.length > 0 && <>
        <h2 className="sec sub">搁置中<span className="sec-count">{dropped.length}</span></h2>
        <ul className="done-list dropped">{dropped.map((p) => (
          <li key={p.id}><KindBadge p={p} /><A to={`/projects/${p.id}`}><b>{p.title}</b>{p.status_reason && <small>{p.status_reason}</small>}</A><button className="chip-btn" disabled={busy} onClick={() => back(p)}><Icon n="undo" size={15} />拿回来</button></li>
        ))}</ul>
      </>}
    </section>
  );
}

function Timeline() {
  const user = useUser();
  const { data, error } = useRemote<Feed>('/activity');
  const [older, setOlder] = useState<Event[]>([]);
  const [more, setMore] = useState<boolean | null>(null);
  const { run, busy } = useAction();
  if (!data) return error ? <p className="error-note">{error.message}</p> : <Loading />;
  const seen = new Set(data.items.map((e) => e.id));
  const items = [...data.items, ...older.filter((e) => !seen.has(e.id))];
  if (!items.length) return <Empty title="还没有动态" icon="chart">勾选里程碑、对调主线，都会记在这里。</Empty>;
  const groups: [string, Event[]][] = [];
  for (const e of items) {
    const d = new Date(e.created_at).toDateString() === new Date().toDateString() ? '今天' : day(e.created_at);
    if (groups.at(-1)?.[0] !== d) groups.push([d, []]);
    groups.at(-1)![1].push(e);
  }
  return (
    <div className="timeline">
      {groups.map(([d, es]) => (
        <div key={d} className="tl-day">
          <h3>{d}</h3>
          <ol>{es.map((e) => (
            <li key={e.id} className={'tl-' + e.action}>
              <span className="tl-dot"><Icon n={DOT[e.action] ?? 'edit'} size={14} /></span>
              <div><p><Avatar id={user(e.actor_id).avatar} size={20} /><b>{user(e.actor_id).name}</b> <A to={`/projects/${e.entity_id}${e.action === 'map_edit' ? '/map' : ''}`}>{e.summary}</A></p>{e.reason && <p className="tl-reason"><Text>{e.reason}</Text></p>}<small><Time ms={e.created_at} /></small></div>
            </li>
          ))}</ol>
        </div>
      ))}
      {(more ?? data.more) && <button className="btn ghost block" disabled={busy} onClick={() => void run(async () => {
        const r: Feed = await api.get(`/activity?before=${items.at(-1)!.id}`);
        setOlder([...older, ...r.items]); setMore(r.more);
      })}>查看更早</button>}
    </div>
  );
}
const DOT: Record<string, Parameters<typeof Icon>[0]['n']> = {
  map_edit: 'map',
  milestone_done: 'check', milestone_undo: 'undo', complete: 'flag', promote: 'up', demote: 'swap', create: 'plus', drop: 'pause', reopen: 'undo', focus: 'up', milestone_add: 'plus',
};
