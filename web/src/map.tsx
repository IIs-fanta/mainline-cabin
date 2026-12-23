import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { MapDoc, MapNode } from '../../server/src/maps.ts';
import { api, Failure, lock, motionOK, useRemote, useStore } from './api.ts';
import { A, Dialog, Empty, Field, Icon, Loading, toast } from './ui.tsx';
import { layout, useCanvas, type Box } from './map-layout.ts';
import './map.css';

type Snapshot = { version: number; doc: MapDoc };
type Edit = { base: Snapshot; node: MapNode; kind: 'add' | 'edit' | 'delete' };
const labels = { chosen: '采用', idea: '备选', dropped: '放弃' };
const states = Object.keys(labels) as MapNode['state'][];

function subtree(nodes: MapNode[], id: string) {
  const removed = new Set([id]);
  for (const parent of removed) for (const n of nodes) if (n.parent === parent) removed.add(n.id);
  return removed;
}

/** 冲突时只重放可验证的单次编辑。删除分支需要重新确认，不能删掉其他人刚加入的内容。 */
function change(edit: Edit, target: Snapshot): MapDoc | null {
  const { node, kind, base } = edit;
  const { nodes } = target.doc;
  if (kind === 'delete') {
    if (base.version !== target.version) return null;
    const ids = subtree(nodes, node.id);
    return { nodes: nodes.filter(n => !ids.has(n.id)) };
  }
  if (kind === 'add') {
    if (!nodes.some(n => n.id === node.parent) || nodes.some(n => n.id === node.id)) return null;
    return { nodes: [...nodes.map(n => n.id === node.parent ? { ...n, collapsed: false } : n), node] };
  }
  const old = base.doc.nodes.find(n => n.id === node.id)!;
  const current = nodes.find(n => n.id === node.id);
  if (!current) return null;
  const merged = { ...current };
  for (const field of ['text', 'note', 'state', 'collapsed'] as const) {
    if (old[field] === node[field]) continue;
    if (current[field] !== old[field] && current[field] !== node[field]) return null;
    Object.assign(merged, { [field]: node[field] });
  }
  return { nodes: nodes.map(n => n.id === node.id ? merged : n) };
}

export function ProjectMap({ id }: { id: number }) {
  const path = `/projects/${id}/map`;
  const { data, error, reload } = useRemote<Snapshot>(path);
  if (!data) return <div className="page narrow">{error
    ? <Empty icon="map" title="暂时打不开思路图" action={<><button className="btn primary" onClick={reload}>重试</button><A to="/" className="back">回到主线</A></>}>{error.message}</Empty>
    : <Loading label="正在读取思路图" />}</div>;
  return <Editor incoming={data} path={path} id={id} stale={!!error} />;
}

function Editor({ incoming, path, id, stale }: { incoming: Snapshot; path: string; id: number; stale: boolean }) {
  const online = useStore(s => s.online);
  const [saved, setSaved] = useState<Snapshot>(incoming);
  const latest = incoming.version >= saved.version ? incoming : saved;
  const nodes = latest.doc.nodes;
  const [compact, setCompact] = useState(() => matchMedia('(max-width: 760px)').matches);
  useEffect(() => {
    const query = matchMedia('(max-width: 760px)');
    const sync = () => setCompact(query.matches);
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);
  const tree = useMemo(() => layout(nodes, compact), [nodes, compact]);
  const canvas = useCanvas(tree);
  const { view } = canvas;
  const [selected, select] = useState(tree.root.id);
  const active = tree.boxes.get(selected) ?? tree.boxes.get(tree.root.id)!;
  const node = active.node;
  const [edit, setEdit] = useState<Edit | null>(null);
  const [issue, setIssue] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const focusId = useRef<string | null>(node.id);
  const working = useRef(false);
  const [leaving, setLeaving] = useState<Box[]>([]);
  const previous = useRef(tree);
  useLayoutEffect(() => {
    const out = [...previous.current.boxes.values()].filter(b => !tree.boxes.has(b.node.id));
    previous.current = tree;
    if (!out.length || !motionOK()) {
      setLeaving(current => current.length ? [] : current);
      return;
    }
    setLeaving(out);
    const timer = setTimeout(() => setLeaving([]), 210);
    return () => clearTimeout(timer);
  }, [tree]);
  useEffect(() => {
    if (edit || !focusId.current) return;
    const box = tree.boxes.get(focusId.current) ?? active;
    focusId.current = null;
    canvas.ref.current?.querySelector<HTMLElement>('[aria-pressed=true]')?.focus({ preventScroll: true });
    canvas.reveal(box);
  }, [tree, selected, edit]);
  const close = () => {
    if (working.current) return;
    setIssue(null);
    setEdit(null);
    focusId.current = selected;
  };
  const save = async (action: Edit, target = action.base) => {
    if (working.current) return;
    const doc = change(action, target);
    if (!doc) return;
    working.current = true;
    setBusy(true);
    setIssue(null);
    try {
      const result: Snapshot = await api.put(path, { version: target.version, doc });
      setSaved(result);
      setEdit(null);
      const next = action.kind === 'delete' ? action.node.parent! : action.node.id;
      focusId.current = next;
      select(next);
    } catch (e) {
      const failure = e as Failure;
      if (failure.code === 'conflict') setSaved(failure.info.current);
      setEdit(action);
      setIssue(failure);
    } finally {
      working.current = false;
      setBusy(false);
    }
  };
  const patch = (fields: Partial<MapNode>) => void save({ kind: 'edit', base: latest, node: { ...node, ...fields } });
  const add = (sibling = false) => {
    if (nodes.length >= 300) return toast('已达 300 个节点，请先整理分支');
    setEdit({ kind: 'add', base: latest, node: {
      id: crypto.randomUUID(), parent: sibling && node.parent ? node.parent : node.id,
      text: '', note: '', state: 'idea', collapsed: false,
    } });
  };
  const open = (n: MapNode, kind: Edit['kind'] = 'edit') => {
    select(n.id);
    setEdit({ node: n, kind, base: latest });
  };
  const shortcut = (e: KeyboardEvent) => {
    if (edit || busy || e.nativeEvent.isComposing || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === 'Tab') add();
    else if (e.key === 'Enter') add(true);
    else if (e.key === 'Delete' && node.parent) open(node, 'delete');
    else if (e.key === 'F2') open(node);
    else return;
    e.preventDefault();
  };
  const conflict = issue?.code === 'conflict';
  const remote = edit && latest.doc.nodes.find(n => n.id === edit.node.id);
  const mergeable = conflict && edit && change(edit, latest);
  const zoom = Math.max(1, Math.round(view.scale * 100));
  return (
    <section className="mind-map" aria-label="思路图">
      <header className="map-head">
        <A className="icon-btn" to={`/projects/${id}`} aria-label="返回项目"><Icon n="back" /></A>
        <h1><Icon n="map" />思路图</h1><span className="map-title">{tree.root.text}</span>
        <span className="grow" />
        <span className="map-sync" role="status">{!online || stale ? '同步中断' : busy ? '保存中…' : !latest.version ? '尚未编辑' : '已保存'}</span>
        <button className="icon-btn lock-btn" aria-label="锁定" onClick={() => void lock()}><Icon n="lock" /></button>
      </header>
      <div className="map-space">
        <div className="map-zoom map-glass">
          <button className="icon-btn" aria-label="缩小" onClick={() => canvas.scaleBy(.8)}><Icon n="fold" size={17} /></button>
          <button className="map-percent" title="恢复原始大小" onClick={() => canvas.scaleBy(1 / view.scale)}>{zoom}%</button>
          <button className="icon-btn" aria-label="放大" onClick={() => canvas.scaleBy(1.25)}><Icon n="plus" size={17} /></button>
          <button className="icon-btn" aria-label="适应画布" title="适应画布" onClick={() => canvas.fit()}><Icon n="fit" /></button>
        </div>
        <p className="map-stats">{nodes.length} 个节点 · 已采用 {nodes.filter(n => n.state === 'chosen').length} 个</p>
        <div ref={canvas.ref} className={'map-canvas' + (canvas.dragging ? ' dragging' : '')} {...canvas.handlers} onKeyDown={shortcut}
          tabIndex={-1} aria-label="思路图画布" style={{ backgroundPosition: `${view.x}px ${view.y}px` }}>
          <div className="map-plane" style={{ transform: `translate(${view.x}px,${view.y}px) scale(${view.scale})` }}>
            <svg width="1" height="1" aria-hidden>{tree.edges.map(e => <path key={e.id} className={e.state} d={e.path} />)}</svg>
            {[...tree.boxes.values(), ...leaving.filter(b => !tree.boxes.has(b.node.id))].map(({ node: n, x, y, width, count }) => {
              const exit = !tree.boxes.has(n.id);
              return <button key={n.id} type="button" tabIndex={n === node ? 0 : -1} aria-pressed={n === node}
                className={`map-node ${n.state}${n.parent ? '' : ' origin'}${exit ? ' leaving' : ''}`}
                style={{ left: x, top: y, width }} title={[n.text, n.note].filter(Boolean).join('\n')}
                onClick={() => { select(n.id); }} onDoubleClick={() => !busy && open(n)}>
                <b>{n.text}</b>
                <small><i />{labels[n.state]}{n.note && <Icon n="book" size={14} />}{n.collapsed && count > 0 && <span>＋{count}</span>}</small>
              </button>;
            })}
            {nodes.length === 1 && <p className="map-empty">点「子节点」记下第一种方案</p>}
          </div>
        </div>
      </div>
      <div className="map-tools map-glass" role="group" aria-label="节点操作">
        <div>
          <button className="btn primary small" disabled={busy} onClick={() => add()} title="添加子节点（Tab）"><Icon n="plus" size={16} />子节点</button>
          <button className="btn small" disabled={!node.parent || busy} onClick={() => add(true)} title="添加同级节点（Enter）">同级节点</button>
          <button className="btn small" disabled={busy} onClick={() => open(node)}><Icon n="edit" size={16} />编辑备注</button>
        </div>
        <div>
          {states.map(s => <button key={s} className={'btn small state ' + s} aria-pressed={node.state === s} disabled={busy}
            onClick={() => node.state !== s && patch({ state: s })}><i />{labels[s]}</button>)}
          <button className="icon-btn" aria-label={node.collapsed ? '展开分支' : '折叠分支'} title={node.collapsed ? '展开分支' : '折叠分支'}
            disabled={!active.count || busy} onClick={() => patch({ collapsed: !node.collapsed })}><Icon n={node.collapsed ? 'open' : 'hide'} /></button>
          <button className="icon-btn" disabled={!node.parent || busy} aria-label="删除节点" title="删除节点" onClick={() => open(node, 'delete')}><Icon n="trash" size={18} /></button>
        </div>
      </div>
      <p className="map-hint">拖动画布 · 滚轮缩放 · 双击编辑 · Tab 添加子节点 · Enter 添加同级节点</p>
      {edit && <Dialog title={edit.kind === 'add' ? '添加节点' : edit.kind === 'delete' ? '删除分支？' : '编辑节点'} onClose={close} busy={busy}>
        <form className="stack" onSubmit={e => {
          e.preventDefault();
          if (!conflict && edit.node.text.trim()) void save({ ...edit, node: { ...edit.node, text: edit.node.text.trim() } });
        }}>
          {edit.kind === 'delete'
            ? <p>将删除「{edit.node.text}」及其下级，共 {subtree(edit.base.doc.nodes, edit.node.id).size} 个节点。</p>
            : <>
              {edit.node.parent ? <Field label="节点文字"><input autoFocus value={edit.node.text} required maxLength={120} disabled={busy}
                onChange={e => setEdit({ ...edit, node: { ...edit.node, text: e.target.value } })} /></Field>
                : <p className="muted">根节点跟随项目名称，可在项目详情中改名。</p>}
              <Field label="备注"><textarea rows={4} maxLength={1000} autoFocus={!edit.node.parent} placeholder="记录选择的理由或待验证的问题" disabled={busy}
                value={edit.node.note} onChange={e => setEdit({ ...edit, node: { ...edit.node, note: e.target.value } })} /></Field>
            </>}
          {conflict ? <div className="map-conflict" role="alert">
            <b>其他成员刚刚更新了思路图</b>
            {remote && <p>最新内容 · {remote.text}（{labels[remote.state]}）{remote.note}</p>}
            <p>{mergeable ? '可合并到最新版本，保留对方的修改。' : edit.kind === 'delete' ? '分支已更新，请重新核对后再删除。' : '修改有冲突，请先复制需要保留的内容，再重新加载。'}</p>
          </div> : issue && <p className="error-note" role="alert">{issue.message}</p>}
          <div className="actions">
            <button type="button" className="btn ghost" disabled={busy} onClick={close}>{conflict ? '重新加载' : '取消'}</button>
            {conflict ? mergeable && <button type="button" className="btn primary" disabled={busy || !edit.node.text.trim()}
              onClick={() => void save(edit, latest)}>合并保存</button>
              : <button className={'btn ' + (edit.kind === 'delete' ? 'danger' : 'primary')} disabled={busy || !edit.node.text.trim()}>{edit.kind === 'delete' ? '确认删除' : '保存'}</button>}
          </div>
        </form>
      </Dialog>}
    </section>
  );
}
