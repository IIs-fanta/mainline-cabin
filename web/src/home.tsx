import type { CSSProperties } from 'react';
import { type Project, useOverview } from './api.ts';
import { A, Bar, Faces, Icon, Ring, stageText } from './ui.tsx';
import { mainsOf, sidesOf, useFlows } from './project.tsx';

export const weekStart = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
};
const greet = () => {
  const h = new Date().getHours();
  return h < 5 ? '夜深了' : h < 9 ? '早上好' : h < 12 ? '上午好' : h < 14 ? '中午好' : h < 18 ? '下午好' : '晚上好';
};
const vt = (p: Project, i: number) => ({ '--vt': `p-${p.id}`, '--i': i }) as CSSProperties;

export function Home() {
  const o = useOverview();
  const flows = useFlows();
  const mains = mainsOf(o.projects), sides = sidesOf(o.projects);
  const since = weekStart();
  const weekMs = o.projects.flatMap((p) => p.milestones).filter((m) => m.done && (m.done_at ?? 0) >= since).length;
  const finished = o.projects.filter((p) => p.status === 'done');
  const slots = Array.from({ length: o.limit }, (_, i) => mains[i] ?? null);
  return (
    <div className="page home">
      <header className="home-head rise">
        <div>
          <p className="eyebrow">{new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })}</p>
          <h1>{greet()}，{o.me.name}</h1>
          <p className="muted">本周已达成 <b className="num">{weekMs}</b> 个里程碑{mains.length < o.limit ? `，还有 ${o.limit - mains.length} 个主线位空着` : '，三条主线都在推进'}</p>
        </div>
        <button className="btn primary" onClick={() => void flows.open('new-side')}><Icon n="plus" size={18} />新建</button>
      </header>

      <section className="block">
        <div className="sec-head"><h2>主线<span className="sec-count">{mains.length}/{o.limit}</span></h2><p className="muted">同时只推进这几件事</p></div>
        <div className="mains">
          {slots.map((p, i) => (p ? <MainCard key={p.id} p={p} i={i} flows={flows} /> : <EmptySlot key={'e' + i} i={i} hasSides={sides.length > 0} onNew={() => void flows.open('new-main')} />))}
        </div>
      </section>

      <section className="block">
        <div className="sec-head"><h2>支线<span className="sec-count">{sides.length}</span></h2><p className="muted">想做的都可以先放这里，随时升为主线</p></div>
        <div className="sides">
          {sides.map((p, i) => <SideCard key={p.id} p={p} i={i} flows={flows} />)}
          <button className="scard add rise" style={{ '--i': sides.length } as CSSProperties} onClick={() => void flows.open('new-side')}><Icon n="plus" size={22} /><span>新支线</span></button>
        </div>
      </section>

      <section className="block shortcuts rise" style={{ '--i': 6 } as CSSProperties}>
        <A to="/progress" className="shortcut"><Icon n="chart" size={22} /><span><b>{finished.length}</b> 个已完成</span><Icon n="next" size={18} /></A>
        <A to="/ideas" className="shortcut"><Icon n="bulb" size={22} /><span><b>{o.idea_count}</b> 条灵感</span><Icon n="next" size={18} /></A>
        <A to="/notes" className="shortcut"><Icon n="book" size={22} /><span><b>{o.note_count}</b> 篇收藏</span><Icon n="next" size={18} /></A>
      </section>
      {flows.node}
    </div>
  );
}

type Flows = ReturnType<typeof useFlows>;

function MainCard({ p, i, flows }: { p: Project; i: number; flows: Flows }) {
  const ready = p.progress.stage === 'awaiting';
  return (
    <article className={`mcard tone-${i + 1} rise` + (ready ? ' ready' : '')} style={vt(p, i)}>
      <div className="mcard-top">
        <span className="mcard-no">{String(i + 1).padStart(2, '0')}</span>
        <Ring p={p} size={68} stroke={6} />
      </div>
      <A to={`/projects/${p.id}`} className="stretch"><h3>{p.title}</h3></A>
      {p.summary && <p className="mcard-sum">{p.summary}</p>}
      {p.blocker && <p className="mcard-block"><Icon n="block" size={16} />{p.blocker}</p>}
      <div className="mcard-next"><span>下一步</span><p>{p.next_action || '还没写下一步'}</p></div>
      {p.milestones.length > 0 && (
        <div className="mcard-ms" aria-label={`${p.progress.doneCount}/${p.progress.count} 个里程碑`}>
          {p.milestones.map((m) => <i key={m.id} className={m.done ? 'on' : ''} title={m.title} style={{ flexGrow: m.weight }} />)}
        </div>
      )}
      <footer className="mcard-foot">
        <Faces ids={p.member_ids} lead={p.lead_id} size={26} />
        <span className="grow" />
        <MapLink p={p} />
        <button className="icon-btn soft" aria-label={`把「${p.title}」换成支线`} title="遇到困难？换成支线" onClick={() => void flows.open('demote', p)}><Icon n="swap" size={18} /></button>
        <button className={'btn small ' + (ready ? 'success' : 'soft')} onClick={(e) => void flows.open('complete', p, e.currentTarget)}><Icon n="check" size={16} />{ready ? '收尾' : '完成'}</button>
      </footer>
    </article>
  );
}

function EmptySlot({ i, hasSides, onNew }: { i: number; hasSides: boolean; onNew: () => void }) {
  return (
    <div className="mcard slot rise" style={{ '--i': i } as CSSProperties}>
      <span className="mcard-no">{String(i + 1).padStart(2, '0')}</span>
      <div className="slot-body">
        <p><b>空着一个主线位</b></p>
        <p className="muted">{hasSides ? '在下方支线里点「升为主线」，或者新建一条' : '新建一条主线，写下要推进的事'}</p>
        <button className="btn soft small" onClick={onNew}><Icon n="plus" size={16} />新建主线</button>
      </div>
    </div>
  );
}

function MapLink({ p }: { p: Project }) {
  return <A to={`/projects/${p.id}/map`} className="map-link"><Icon n="map" size={16} />思路图</A>;
}

function SideCard({ p, i, flows }: { p: Project; i: number; flows: Flows }) {
  return (
    <article className="scard rise" style={vt(p, i)}>
      <MapLink p={p} />
      <A to={`/projects/${p.id}`} className="stretch"><h3>{p.title}</h3></A>
      <p className="scard-sum">{p.blocker ? <><Icon n="block" size={14} />{p.blocker}</> : p.next_action || p.summary || '还没写下一步'}</p>
      <Bar p={p} />
      <footer className="scard-foot">
        <Faces ids={p.member_ids} lead={p.lead_id} size={22} />
        <span className="scard-pct">{stageText(p)}</span>
        <span className="grow" />
        <button className="chip-btn" onClick={(e) => void flows.open('promote', p, e.currentTarget)}><Icon n="up" size={15} />升为主线</button>
      </footer>
    </article>
  );
}
