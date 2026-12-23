import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import type { MapNode } from '../../server/src/maps.ts';

type Point = { x: number; y: number };
export type Box = Point & { node: MapNode; width: number; count: number };
const row = 118;

/** 先按可见叶子数分配每棵子树的高度，再把父节点放在子树中线。 */
export function layout(nodes: MapNode[], compact: boolean) {
  const gap = compact ? 20 : 88;
  const root = nodes.find(n => n.parent === null)!;
  const children = new Map<string, MapNode[]>();
  for (const n of nodes) {
    if (!n.parent) continue;
    if (!children.has(n.parent)) children.set(n.parent, []);
    children.get(n.parent)!.push(n);
  }
  const visible = (n: MapNode) => n.collapsed ? [] : children.get(n.id) ?? [];
  const heights = new Map<string, number>();
  function measure(n: MapNode): number {
    const h = visible(n).reduce((sum, child) => sum + measure(child), 0) || row;
    heights.set(n.id, h);
    return h;
  }
  measure(root);
  const boxes = new Map<string, Box>(), edges: { id: string; path: string; state: MapNode['state'] }[] = [];
  function place(node: MapNode, x: number, y: number) {
    const width = compact ? (node === root ? 100 : 86) : Math.min(222, Math.max(node === root ? 184 : 146, 48 + node.text.length * 17));
    const box = { node, x, y, width, count: children.get(node.id)?.length ?? 0 };
    boxes.set(node.id, box);
    return box;
  }
  function branch(parent: Box, list: MapNode[], dir: number, height: number) {
    let top = parent.y - height / 2;
    const start = parent.x + dir * parent.width / 2, end = start + dir * gap;
    const mid = (start + end) / 2;
    for (const n of list) {
      const h = heights.get(n.id)!;
      const box = place(n, end, top + h / 2);
      box.x += dir * box.width / 2;
      edges.push({ id: n.id, state: n.state, path: `M${start} ${parent.y} C${mid} ${parent.y} ${mid} ${box.y} ${end} ${box.y}` });
      branch(box, visible(n), dir, h);
      top += h;
    }
  }
  const center = place(root, 0, 0);
  const sides = [1, -1].map(dir => ({ dir, list: [] as MapNode[], height: 0 }));
  for (const n of visible(root)) {
    const side = sides[0]!.height <= sides[1]!.height ? sides[0]! : sides[1]!;
    side.list.push(n);
    side.height += heights.get(n.id)!;
  }
  for (const s of sides) branch(center, s.list, s.dir, s.height);
  const all = [...boxes.values()];
  const left = Math.min(...all.map(b => b.x - b.width / 2)), right = Math.max(...all.map(b => b.x + b.width / 2));
  return { root, boxes, edges, compact, width: right - left, height: Math.max(row, ...sides.map(s => s.height)), cx: (left + right) / 2 };
}

type View = Point & { scale: number };
function zoom(v: View, factor: number, from: Point, to = from): View {
  const scale = Math.max(.005, Math.min(2.5, v.scale * factor));
  return { scale, x: to.x + (v.x - from.x) * scale / v.scale, y: to.y + (v.y - from.y) * scale / v.scale };
}

/** 所有指针使用画布局部坐标，缩放保持鼠标位置或两指中点下的内容不动。 */
export function useCanvas(tree: ReturnType<typeof layout>) {
  const ref = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const [view, set] = useState<View>({ x: 0, y: 0, scale: 1 });
  const [dragging, setDragging] = useState(false);
  const center = () => ({ x: ref.current!.clientWidth / 2, y: ref.current!.clientHeight / 2 });
  const fit = (initial = false) => {
    const { x, y } = center();
    const scale = Math.max(initial ? .64 : .005, Math.min(1, (x * 2 - 24) / tree.width, (y * 2 - 104) / tree.height));
    // 很深的树以根为起点，避免初次打开只看到中间几层。
    const cx = initial && tree.width * scale > x * 2 ? 0 : tree.cx;
    set({ x: x - cx * scale, y, scale });
  };
  const reset = useRef(fit);
  reset.current = fit;
  useLayoutEffect(() => {
    const el = ref.current!;
    const resize = () => reset.current(true);
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const at = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      set(v => zoom(v, Math.exp(-Math.max(-200, Math.min(200, e.deltaY)) * .002), at));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => { ro.disconnect(); el.removeEventListener('wheel', wheel); };
  }, [tree.compact]);
  const point = (e: PointerEvent) => {
    const rect = ref.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const end = (e: PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (!pointers.current.size) setDragging(false);
  };
  const handlers = {
    onPointerDown(e: PointerEvent<HTMLDivElement>) {
      if (e.button || pointers.current.size >= 2 || (e.target as Element).closest('button') && e.pointerType !== 'touch') return;
      if (!(e.target as Element).closest('button')) e.currentTarget.setPointerCapture(e.pointerId);
      pointers.current.set(e.pointerId, point(e));
      setDragging(true);
    },
    onPointerMove(e: PointerEvent<HTMLDivElement>) {
      const prev = pointers.current.get(e.pointerId);
      if (!prev) return;
      const next = point(e);
      pointers.current.set(e.pointerId, next);
      const other = [...pointers.current].find(([id]) => id !== e.pointerId)?.[1];
      if (other) {
        const mid = (p: Point) => ({ x: (p.x + other.x) / 2, y: (p.y + other.y) / 2 });
        const dist = (p: Point) => Math.max(1, Math.hypot(p.x - other.x, p.y - other.y));
        set(v => zoom(v, dist(next) / dist(prev), mid(prev), mid(next)));
      } else set(v => ({ ...v, x: v.x + next.x - prev.x, y: v.y + next.y - prev.y }));
    },
    onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end,
  };
  const reveal = (box: Box) => {
    const c = center();
    set(v => {
      const x = v.x + box.x * v.scale, y = v.y + box.y * v.scale, pad = box.width / 2 * v.scale + 24;
      return x < pad || x > c.x * 2 - pad || y < 90 || y > c.y * 2 - 80
        ? { ...v, x: c.x - box.x * v.scale, y: c.y - box.y * v.scale } : v;
    });
  };
  return { ref, handlers, view, dragging, reveal, fit, scaleBy: (factor: number) => set(v => zoom(v, factor, center())) };
}
