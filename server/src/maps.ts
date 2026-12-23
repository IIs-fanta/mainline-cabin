import { bad } from './errors.ts';

export interface MapNode {
  id: string;
  parent: string | null;
  text: string;
  note: string;
  state: 'idea' | 'chosen' | 'dropped';
  collapsed: boolean;
}
export interface MapDoc { nodes: MapNode[] }

function fields(value: unknown, names: string[]): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== names.length || !names.every(k => Object.hasOwn(value, k))) {
    throw bad('思路图字段缺失或含有未知字段');
  }
}

const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id);

export function mapDocument(input: unknown, title: string): MapDoc {
  fields(input, ['nodes']);
  if (!Array.isArray(input.nodes) || !input.nodes.length || input.nodes.length > 300) throw bad('思路图需要 1 到 300 个节点');
  const ids = new Set<string>(), children = new Map<string, string[]>();
  let root: string | undefined;
  const nodes = input.nodes.map((n: unknown): MapNode => {
    fields(n, ['id', 'parent', 'text', 'note', 'state', 'collapsed']);
    const { id, parent, text, note, state, collapsed } = n;
    if (!validId(id) || ids.has(id)) throw bad('节点编号无效或重复');
    ids.add(id);
    if (parent === null) {
      if (root) throw bad('思路图只能有一个根节点');
      root = id;
    } else {
      if (!validId(parent)) throw bad('上级节点编号不正确');
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent)!.push(id);
    }
    if (typeof text !== 'string' || !text.trim() || text.length > 120) throw bad('节点文字需要 1 到 120 个字');
    if (typeof note !== 'string' || note.length > 1000) throw bad('节点备注最多 1000 个字');
    if (state !== 'idea' && state !== 'chosen' && state !== 'dropped') throw bad('节点状态不正确');
    if (typeof collapsed !== 'boolean') throw bad('折叠状态不正确');
    return { id, parent, text, note, state, collapsed };
  });
  if (!root) throw bad('缺少根节点');
  // 编号唯一且每个非根节点只有一个上级，从根无法到达的节点必有悬空引用或环。
  const queue = [root];
  for (let i = 0; i < queue.length; i++) queue.push(...(children.get(queue[i]!) ?? []));
  if (queue.length !== nodes.length) throw bad('存在循环引用或找不到上级节点');
  const doc = { nodes };
  const head = nodes.find(n => n.parent === null)!;
  const bytes = Buffer.byteLength(JSON.stringify(doc));
  head.text = title;
  if (bytes > 192 * 1024 || Buffer.byteLength(JSON.stringify(doc)) > 192 * 1024) throw bad('思路图超过 192 KiB，请精简备注');
  return doc;
}
