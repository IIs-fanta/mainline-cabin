import { ApiError, bad, conflict, id, ids, int, links, missing, oneOf, str } from './errors.ts';
import type { Config } from './config.ts';
import type { Db, Row } from './db.ts';
import { dayOf } from './time.ts';
import { mapDocument, type MapDoc } from './maps.ts';

type Body = Record<string, unknown>;
export const AVATARS = ['nimbus', 'ember', 'prism', 'jelly', 'orbit', 'sprout', 'pebble', 'comet', 'lantern', 'ripple', 'moth', 'tide'] as const;
/** 同时推进的主线上限 */
export const MAIN_LIMIT = 3;

/** 进度 = 已完成里程碑权重 ÷ 全部有效里程碑权重；没有里程碑时返回 null，不伪造百分比 */
export function progressOf(status: string, milestones: Row[]) {
  const live = milestones.filter((m) => !m.cancelled);
  const total = live.reduce((a, m) => a + m.weight, 0);
  const done = live.reduce((a, m) => a + (m.done ? m.weight : 0), 0);
  const percent = total ? Math.floor((done / total) * 100) : null;
  return {
    percent, doneWeight: done, totalWeight: total, doneCount: live.filter((m) => m.done).length, count: live.length,
    stage: status === 'done' ? 'done' : percent === null ? 'unplanned' : percent === 100 ? 'awaiting' : 'progress',
  };
}

export class Cabin {
  db: Db;
  cfg: Config;
  now: () => number;
  constructor(db: Db, cfg: Config, now: () => number) {
    this.db = db;
    this.cfg = cfg;
    this.now = now;
  }
  today() {
    return dayOf(this.now(), this.cfg.timeZone);
  }

  /* ================= 记录 ================= */

  private log(actor: number, entity: string, entityId: number, action: string, summary: string, reason = '', detail: unknown = {}) {
    this.db.run(
      'INSERT INTO events(actor_id,entity,entity_id,action,summary,reason,detail,created_at) VALUES(?,?,?,?,?,?,?,?)',
      actor, entity, entityId, action, summary, reason, JSON.stringify(detail), this.now(),
    );
  }
  events(entity: string, entityId: number, limit = 200) {
    return this.db.all('SELECT * FROM events WHERE entity = ? AND entity_id = ? ORDER BY id DESC LIMIT ?', entity, entityId, limit).map(eventOut);
  }
  /** 项目动态：进度页的时间线 */
  activity(before?: number, limit = 60) {
    const rows = this.db.all("SELECT * FROM events WHERE entity = 'project' AND id < ? ORDER BY id DESC LIMIT ?", before ?? Number.MAX_SAFE_INTEGER, limit + 1);
    return { items: rows.slice(0, limit).map(eventOut), more: rows.length > limit };
  }

  private userName(uid: number): string {
    return this.db.get('SELECT name FROM users WHERE id = ?', uid)?.name ?? '';
  }
  private assertUsers(list: number[]) {
    for (const u of list) if (!this.db.get('SELECT 1 x FROM users WHERE id = ?', u)) throw bad('成员不存在');
  }

  /* ================= 项目读取 ================= */

  private project(pid: number): Row {
    const p = this.db.get('SELECT * FROM projects WHERE id = ?', pid);
    if (!p) throw missing('项目');
    return p;
  }
  private milestonesOf(pid: number) {
    return this.db.all('SELECT * FROM milestones WHERE project_id = ? ORDER BY sort, id', pid);
  }
  projectOut(p: Row) {
    const milestones = this.milestonesOf(p.id).filter((m) => !m.cancelled).map((m) => ({ ...m, done: !!m.done, cancelled: false }));
    return {
      ...p,
      links: JSON.parse(p.links),
      member_ids: this.db.all('SELECT user_id FROM project_members WHERE project_id = ? ORDER BY user_id', p.id).map((r) => r.user_id as number),
      milestones,
      progress: progressOf(p.status, milestones),
    };
  }
  projects() {
    return this.db.all("SELECT * FROM projects ORDER BY status = 'active' DESC, kind = 'main' DESC, sort, id").map((p) => this.projectOut(p));
  }
  projectDetail(pid: number) {
    const p = this.project(pid);
    return {
      project: this.projectOut(p),
      events: this.events('project', pid),
      idea: this.db.get('SELECT id, title FROM ideas WHERE project_id = ?', pid) ?? null,
    };
  }

  projectMap(pid: number) {
    const { title } = this.project(pid);
    const row = this.db.get('SELECT * FROM project_maps WHERE project_id = ?', pid);
    const doc: MapDoc = row ? JSON.parse(row.doc) : {
      nodes: [{ id: 'root', parent: null, text: title, note: '', state: 'idea', collapsed: false }],
    };
    // 项目改名不需要改动导图版本，根节点始终取项目当前名称。
    doc.nodes.find(n => n.parent === null)!.text = title;
    return { project_id: pid, doc, version: row?.version ?? 0, updated_by: row?.updated_by ?? null, updated_at: row?.updated_at ?? null };
  }

  saveMap(pid: number, b: Body, uid: number) {
    return this.db.tx(() => {
      const current = this.projectMap(pid);
      if (Object.keys(b).some(k => k !== 'version' && k !== 'doc')) throw bad('思路图参数不正确');
      const version = int(b, 'version', '版本号', 0, Number.MAX_SAFE_INTEGER);
      if (version !== current.version) throw conflict(current);
      const title = current.doc.nodes.find(n => n.parent === null)!.text;
      const doc = mapDocument(b.doc, title);
      this.db.run(`INSERT INTO project_maps(project_id,doc,updated_by,updated_at) VALUES(?,?,?,?)
        ON CONFLICT(project_id) DO UPDATE SET doc=excluded.doc, version=version+1,
        updated_by=excluded.updated_by, updated_at=excluded.updated_at`, pid, JSON.stringify(doc), uid, this.now());
      // 同一人十分钟内连续整理只记一条动态，避免刷屏
      const recent = this.db.get("SELECT id FROM events WHERE entity = 'project' AND entity_id = ? AND action = 'map_edit' AND actor_id = ? AND created_at > ? ORDER BY id DESC LIMIT 1", pid, uid, this.now() - 600_000);
      if (recent) this.db.run('UPDATE events SET created_at = ? WHERE id = ?', this.now(), recent.id);
      else this.log(uid, 'project', pid, 'map_edit', `更新了「${title}」的思路图`);
      return this.projectMap(pid);
    });
  }

  /* ================= 主线名额 ================= */

  private mains(): Row[] {
    return this.db.all("SELECT id, title, sort FROM projects WHERE status = 'active' AND kind = 'main' ORDER BY sort, id");
  }
  private full(title: string) {
    return new ApiError(409, 'main_full', `主线已经有 ${MAIN_LIMIT} 条了。要让「${title}」成为主线，请先选一条主线换成支线`, { limit: MAIN_LIMIT, holding: this.mains() });
  }
  private nextSort(kind: string) {
    return this.db.get("SELECT COALESCE(MAX(sort), 0) + 1 s FROM projects WHERE kind = ? AND status = 'active'", kind)!.s as number;
  }
  private setKind(p: Row, kind: 'main' | 'side', sort: number, reason: string) {
    const now = this.now();
    this.db.run('UPDATE projects SET kind = ?, sort = ?, status_reason = ?, status_at = ?, updated_at = ?, version = version + 1 WHERE id = ?', kind, sort, reason, now, now, p.id);
  }
  private setStatus(p: Row, status: string, reason: string) {
    const now = this.now();
    this.db.run(
      "UPDATE projects SET status = ?, status_reason = ?, status_at = ?, updated_at = ?, version = version + 1, done_at = CASE WHEN ? = 'done' THEN ? ELSE NULL END WHERE id = ?",
      status, reason, now, now, status, now, p.id,
    );
  }
  private active(p: Row) {
    if (p.status !== 'active') throw new ApiError(409, 'bad_state', `「${p.title}」已经${p.status === 'done' ? '完成' : '搁置'}了`);
  }

  /**
   * 支线升为主线。主线已满时必须指定换下哪一条，被换下的主线变为支线，并写明原因；
   * 新主线接替它的位置
   */
  promote(pid: number, b: Body, uid: number) {
    return this.db.tx(() => {
      const p = this.project(pid);
      this.active(p);
      if (p.kind === 'main') throw new ApiError(409, 'bad_state', `「${p.title}」已经是主线`);
      if (b.swap_out_id != null) {
        const out = this.project(id(b.swap_out_id, '换下的主线'));
        if (out.status !== 'active' || out.kind !== 'main') throw bad('只能换下正在推进的主线');
        this.swap(out, p, str(b, 'reason', '换下的原因', { min: 2, max: 500 }), uid);
      } else {
        if (this.mains().length >= MAIN_LIMIT) throw this.full(p.title);
        this.setKind(p, 'main', this.nextSort('main'), '');
        this.log(uid, 'project', p.id, 'promote', `「${p.title}」升为主线`);
      }
      return this.projectOut(this.project(pid));
    });
  }

  /** 主线遇到困难：换成支线，可同时指定一条支线顶上 */
  demote(pid: number, b: Body, uid: number) {
    return this.db.tx(() => {
      const p = this.project(pid);
      this.active(p);
      if (p.kind !== 'main') throw new ApiError(409, 'bad_state', `「${p.title}」已经是支线`);
      const reason = str(b, 'reason', '换下的原因', { min: 2, max: 500 });
      if (b.replace_with_id != null) {
        const inn = this.project(id(b.replace_with_id, '接替的支线'));
        if (inn.status !== 'active' || inn.kind !== 'side') throw bad('只能由正在推进的支线接替');
        this.swap(p, inn, reason, uid);
      } else {
        this.setKind(p, 'side', this.nextSort('side'), reason);
        this.db.run('UPDATE projects SET blocker = ? WHERE id = ?', reason, p.id);
        this.log(uid, 'project', p.id, 'demote', `「${p.title}」从主线换为支线`, reason);
      }
      return this.projectOut(this.project(pid));
    });
  }

  private swap(out: Row, inn: Row, reason: string, uid: number) {
    this.setKind(out, 'side', this.nextSort('side'), reason);
    this.db.run('UPDATE projects SET blocker = ? WHERE id = ?', reason, out.id);
    this.setKind(inn, 'main', out.sort, '');
    this.log(uid, 'project', out.id, 'demote', `「${out.title}」换为支线，由「${inn.title}」接替`, reason, { with: inn.id });
    this.log(uid, 'project', inn.id, 'promote', `「${inn.title}」接替「${out.title}」成为主线`, reason, { with: out.id });
  }

  /** 调整主线顺序：把一条主线移到第一位 */
  focus(pid: number, uid: number) {
    return this.db.tx(() => {
      const p = this.project(pid);
      if (p.status !== 'active' || p.kind !== 'main') throw new ApiError(409, 'bad_state', '只有正在推进的主线可以调整顺序');
      const min = this.db.get("SELECT MIN(sort) s FROM projects WHERE status = 'active' AND kind = 'main'")!.s as number;
      this.db.run('UPDATE projects SET sort = ?, version = version + 1 WHERE id = ?', min - 1, pid);
      this.log(uid, 'project', pid, 'focus', `把「${p.title}」排到第一条主线`);
      return this.projectOut(this.project(pid));
    });
  }

  complete(pid: number, b: Body, uid: number) {
    return this.db.tx(() => {
      const p = this.project(pid);
      this.active(p);
      const note = str(b, 'note', '完成说明', { max: 1000 });
      this.setStatus(p, 'done', '');
      this.db.run("UPDATE projects SET accept_note = ?, blocker = '' WHERE id = ?", note, pid);
      this.log(uid, 'project', pid, 'complete', `「${p.title}」完成了`, note);
      return this.projectOut(this.project(pid));
    });
  }

  /** 暂时不做了：移出主线与支线，随时可以拿回来 */
  drop(pid: number, b: Body, uid: number) {
    return this.db.tx(() => {
      const p = this.project(pid);
      this.active(p);
      const reason = str(b, 'reason', '搁置原因', { max: 500 });
      this.setStatus(p, 'dropped', reason);
      this.log(uid, 'project', pid, 'drop', `搁置「${p.title}」`, reason);
      return this.projectOut(this.project(pid));
    });
  }

  /** 完成或搁置的项目重新拿回来，先作为支线 */
  reopen(pid: number, b: Body, uid: number) {
    return this.db.tx(() => {
      const p = this.project(pid);
      if (p.status === 'active') throw new ApiError(409, 'bad_state', '这个项目正在推进');
      const reason = str(b, 'reason', '原因', { max: 500 });
      this.setStatus(p, 'active', reason);
      this.setKind(this.project(pid), 'side', this.nextSort('side'), reason);
      this.db.run("UPDATE projects SET accept_note = '' WHERE id = ?", pid);
      this.log(uid, 'project', pid, 'reopen', `重新拿回「${p.title}」，作为支线`, reason);
      return this.projectOut(this.project(pid));
    });
  }

  /* ================= 项目编辑 ================= */

  private setMembers(pid: number, lead: number, members: number[]) {
    const all = [...new Set([lead, ...members])];
    this.assertUsers(all);
    this.db.run('DELETE FROM project_members WHERE project_id = ?', pid);
    for (const u of all) this.db.run('INSERT INTO project_members VALUES(?,?)', pid, u);
  }

  createProject(b: Body, uid: number, fromIdea?: Row) {
    return this.db.tx(() => {
      const title = str(b, 'title', '名称', { min: 2, max: 60 });
      const kind = b.kind == null ? 'side' : oneOf(b, 'kind', '类型', ['main', 'side'] as const);
      if (kind === 'main' && this.mains().length >= MAIN_LIMIT) throw this.full(title);
      const lead = b.lead_id == null ? uid : id(b.lead_id, '牵头人');
      this.assertUsers([lead]);
      const now = this.now();
      const pid = this.db.run(
        `INSERT INTO projects(title,summary,kind,lead_id,done_def,next_action,links,sort,created_by,created_at,updated_at,status_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
        title, str(b, 'summary', '一句话说明', { max: 200 }), kind, lead, str(b, 'done_def', '怎样算完成', { max: 2000 }),
        str(b, 'next_action', '下一步', { max: 300 }), links(b), this.nextSort(kind), uid, now, now, now,
      ).id;
      this.setMembers(pid, lead, ids(b, 'member_ids', '参与成员'));
      const ms = b.milestones ?? [];
      if (!Array.isArray(ms) || ms.length > 30) throw bad('里程碑最多 30 个');
      ms.forEach((m, i) => this.insertMilestone(pid, m ?? {}, i + 1));
      const what = kind === 'main' ? '主线' : '支线';
      this.log(uid, 'project', pid, 'create', fromIdea ? `把灵感「${fromIdea.title}」变成${what}` : `新建${what}「${title}」`);
      return this.projectOut(this.project(pid));
    });
  }

  updateProject(pid: number, b: Body, uid: number) {
    return this.db.tx(() => {
      const p = this.project(pid);
      if (b.version !== p.version) throw conflict(this.projectOut(p));
      const next: Row = {};
      const text = (k: string, label: string, max: number, min = 0) => {
        if (k in b) next[k] = str(b, k, label, { min, max });
      };
      text('title', '名称', 60, 2);
      text('summary', '一句话说明', 200);
      text('done_def', '怎样算完成', 2000);
      text('next_action', '下一步', 300);
      text('blocker', '卡点', 500);
      if ('links' in b) next.links = links(b);
      if ('lead_id' in b) this.assertUsers([(next.lead_id = id(b.lead_id, '牵头人'))]);

      const changed = Object.keys(next).filter((k) => next[k] !== p[k]);
      const oldMembers = this.db.all('SELECT user_id FROM project_members WHERE project_id = ? ORDER BY user_id', pid).map((r) => r.user_id as number);
      const lead = next.lead_id ?? p.lead_id;
      const members = [...new Set([lead, ...('member_ids' in b ? ids(b, 'member_ids', '参与成员') : oldMembers)])].sort((x, y) => x - y);
      const membersChanged = members.join() !== oldMembers.join();
      if (!changed.length && !membersChanged) return this.projectOut(p);

      // 列名来自上方固定清单
      if (changed.length) this.db.run(`UPDATE projects SET ${changed.map((k) => k + ' = ?').join(', ')} WHERE id = ?`, ...changed.map((k) => next[k]), pid);
      if (membersChanged) this.setMembers(pid, lead, members);
      this.db.run('UPDATE projects SET version = version + 1, updated_at = ? WHERE id = ?', this.now(), pid);

      const label: Record<string, string> = { title: '名称', summary: '说明', done_def: '完成标准', next_action: '下一步', blocker: '卡点', links: '链接', lead_id: '牵头人' };
      const title = next.title ?? p.title;
      let summary = `更新「${title}」的${[...changed.map((k) => label[k]), ...(membersChanged && !changed.includes('lead_id') ? ['参与成员'] : [])].join('、')}`;
      if (changed.length === 1) {
        if (changed[0] === 'lead_id') summary = `「${title}」改由${this.userName(lead)}牵头`;
        if (changed[0] === 'blocker') summary = next.blocker ? `「${title}」遇到卡点：${next.blocker.slice(0, 60)}` : `「${title}」的卡点解决了`;
        if (changed[0] === 'next_action') summary = `「${title}」的下一步：${next.next_action.slice(0, 60)}`;
      }
      const diff = Object.fromEntries(changed.map((k) => [label[k], k === 'lead_id' ? [this.userName(p[k]), this.userName(next[k])] : [p[k], next[k]]]));
      this.log(uid, 'project', pid, 'update', summary, str(b, 'reason', '原因', { max: 500 }), { diff });
      return this.projectOut(this.project(pid));
    });
  }

  /* ================= 里程碑 ================= */

  private insertMilestone(pid: number, m: Body, sort: number) {
    return this.db.run('INSERT INTO milestones(project_id,title,weight,sort,created_at) VALUES(?,?,?,?,?)',
      pid, str(m, 'title', '里程碑名称', { min: 1, max: 80 }), m.weight == null ? 1 : int(m, 'weight', '权重', 1, 100), sort, this.now()).id;
  }
  private editable(p: Row) {
    if (p.status !== 'active') throw new ApiError(409, 'bad_state', `「${p.title}」已经${p.status === 'done' ? '完成' : '搁置'}，需要继续时请先重新拿回来`);
  }
  private touch(pid: number) {
    this.db.run('UPDATE projects SET updated_at = ? WHERE id = ?', this.now(), pid);
  }

  addMilestone(pid: number, b: Body, uid: number) {
    return this.db.tx(() => {
      const p = this.project(pid);
      this.editable(p);
      const s = this.db.get('SELECT COUNT(*) n, COALESCE(MAX(sort),0)+1 next FROM milestones WHERE project_id = ? AND cancelled = 0', pid)!;
      if (s.n >= 60) throw bad('里程碑数量过多，请先收敛范围');
      const mid = this.insertMilestone(pid, b, s.next);
      const m = this.db.get('SELECT * FROM milestones WHERE id = ?', mid)!;
      this.touch(pid);
      this.log(uid, 'project', pid, 'milestone_add', `为「${p.title}」增加里程碑「${m.title}」`, '', { milestone_id: mid });
      return this.projectOut(this.project(pid));
    });
  }

  updateMilestone(mid: number, b: Body, uid: number) {
    return this.db.tx(() => {
      const m = this.db.get('SELECT * FROM milestones WHERE id = ?', mid);
      if (!m || m.cancelled) throw missing('里程碑');
      const p = this.project(m.project_id);
      if (b.version !== m.version) throw conflict(this.projectOut(p));
      this.editable(p);
      const now = this.now();
      if ('done' in b && !!b.done !== !!m.done) {
        const done = !!b.done;
        this.db.run('UPDATE milestones SET done = ?, done_at = ?, done_by = ?, version = version + 1 WHERE id = ?', done ? 1 : 0, done ? now : null, done ? uid : null, mid);
        this.log(uid, 'project', p.id, done ? 'milestone_done' : 'milestone_undo', done ? `达成「${p.title}」的里程碑「${m.title}」` : `撤回「${p.title}」的里程碑「${m.title}」`, '', { milestone_id: mid });
      }
      if ('title' in b || 'weight' in b) {
        const title = 'title' in b ? str(b, 'title', '里程碑名称', { min: 1, max: 80 }) : m.title;
        const weight = 'weight' in b ? int(b, 'weight', '权重', 1, 100) : m.weight;
        if (title !== m.title || weight !== m.weight) {
          this.db.run('UPDATE milestones SET title = ?, weight = ?, version = version + 1 WHERE id = ?', title, weight, mid);
          this.log(uid, 'project', p.id, 'milestone_edit', `调整「${p.title}」的里程碑「${title}」`, '', { diff: { 名称: [m.title, title], 权重: [m.weight, weight] } });
        }
      }
      this.touch(p.id);
      return this.projectOut(this.project(p.id));
    });
  }

  cancelMilestone(mid: number, uid: number) {
    return this.db.tx(() => {
      const m = this.db.get('SELECT * FROM milestones WHERE id = ?', mid);
      if (!m || m.cancelled) throw missing('里程碑');
      const p = this.project(m.project_id);
      this.editable(p);
      this.db.run('UPDATE milestones SET cancelled = 1, version = version + 1 WHERE id = ?', mid);
      this.touch(p.id);
      this.log(uid, 'project', p.id, 'milestone_cancel', `删除「${p.title}」的里程碑「${m.title}」`, '', { milestone_id: mid });
      return this.projectOut(this.project(p.id));
    });
  }

  moveMilestone(mid: number, b: Body) {
    return this.db.tx(() => {
      const dir = oneOf(b, 'dir', '方向', ['up', 'down'] as const);
      const m = this.db.get('SELECT * FROM milestones WHERE id = ?', mid);
      if (!m || m.cancelled) throw missing('里程碑');
      const p = this.project(m.project_id);
      this.editable(p);
      const live = this.milestonesOf(p.id).filter((x) => !x.cancelled);
      const i = live.findIndex((x) => x.id === mid), other = live[i + (dir === 'up' ? -1 : 1)];
      if (i >= 0 && other) {
        this.db.run('UPDATE milestones SET sort = ? WHERE id = ?', other.sort, mid);
        this.db.run('UPDATE milestones SET sort = ? WHERE id = ?', m.sort, other.id);
      }
      return this.projectOut(p);
    });
  }

  /* ================= 灵感库 ================= */

  private idea(iid: number): Row {
    const i = this.db.get('SELECT * FROM ideas WHERE id = ?', iid);
    if (!i) throw missing('灵感');
    return i;
  }
  private ideaOut(i: Row, uid: number) {
    return {
      ...i,
      links: JSON.parse(i.links),
      fav: !!this.db.get('SELECT 1 x FROM idea_favs WHERE idea_id = ? AND user_id = ?', i.id, uid),
      fans: this.db.all('SELECT user_id FROM idea_favs WHERE idea_id = ? ORDER BY user_id', i.id).map((r) => r.user_id as number),
      comments: this.db.get("SELECT COUNT(*) n FROM messages WHERE scope = 'idea' AND idea_id = ?", i.id)!.n as number,
    };
  }
  ideas(uid: number) {
    return this.db.all('SELECT * FROM ideas ORDER BY id DESC').map((i) => this.ideaOut(i, uid));
  }
  ideaDetail(iid: number, uid: number) {
    return { idea: this.ideaOut(this.idea(iid), uid), events: this.events('idea', iid) };
  }
  createIdea(b: Body, uid: number) {
    return this.db.tx(() => {
      const title = str(b, 'title', '灵感', { min: 2, max: 60 });
      const now = this.now();
      const iid = this.db.run('INSERT INTO ideas(title,body,links,author_id,created_at,updated_at) VALUES(?,?,?,?,?,?)', title, str(b, 'body', '补充说明', { max: 10000 }), links(b), uid, now, now).id;
      this.log(uid, 'idea', iid, 'create', `记下灵感「${title}」`);
      return this.ideaOut(this.idea(iid), uid);
    });
  }
  updateIdea(iid: number, b: Body, uid: number) {
    return this.db.tx(() => {
      const i = this.idea(iid);
      if (i.author_id !== uid) throw new ApiError(403, 'author_only', '只能编辑自己记下的灵感，可以在下方补充讨论');
      if (b.version !== i.version) throw conflict(this.ideaOut(i, uid));
      const n = { title: str(b, 'title', '灵感', { min: 2, max: 60 }), body: str(b, 'body', '补充说明', { max: 10000 }), links: links(b) };
      if (n.title === i.title && n.body === i.body && n.links === i.links) return this.ideaOut(i, uid);
      this.db.run('UPDATE ideas SET title = ?, body = ?, links = ?, version = version + 1, updated_at = ? WHERE id = ?', n.title, n.body, n.links, this.now(), iid);
      this.log(uid, 'idea', iid, 'update', `修改灵感「${n.title}」`, '', { before: { title: i.title, body: i.body, links: JSON.parse(i.links) } });
      return this.ideaOut(this.idea(iid), uid);
    });
  }
  favIdea(iid: number, b: Body, uid: number) {
    this.idea(iid);
    if (b.fav) this.db.run('INSERT OR IGNORE INTO idea_favs VALUES(?,?)', iid, uid);
    else this.db.run('DELETE FROM idea_favs WHERE idea_id = ? AND user_id = ?', iid, uid);
    return this.ideaOut(this.idea(iid), uid);
  }
  archiveIdea(iid: number, b: Body, uid: number) {
    return this.db.tx(() => {
      const i = this.idea(iid), archived = !!b.archived;
      if (i.author_id !== uid) throw new ApiError(403, 'author_only', '只能收起自己记下的灵感');
      if (i.status === 'promoted') throw new ApiError(409, 'bad_state', '这个灵感已经变成项目了');
      this.db.run('UPDATE ideas SET status = ?, version = version + 1, updated_at = ? WHERE id = ?', archived ? 'archived' : 'open', this.now(), iid);
      this.log(uid, 'idea', iid, archived ? 'archive' : 'restore', `${archived ? '收起' : '取回'}灵感「${i.title}」`);
      return this.ideaOut(this.idea(iid), uid);
    });
  }
  /** 灵感变成一条支线 */
  promoteIdea(iid: number, uid: number) {
    return this.db.tx(() => {
      const i = this.idea(iid);
      if (i.status === 'promoted') throw new ApiError(409, 'bad_state', '这个灵感已经变成项目了', { project_id: i.project_id });
      const p = this.createProject({ title: i.title, kind: 'side', summary: i.body.replace(/\s+/g, ' ').slice(0, 200), links: JSON.parse(i.links), lead_id: uid, member_ids: [i.author_id] }, uid, i);
      this.db.run("UPDATE ideas SET status = 'promoted', project_id = ?, version = version + 1, updated_at = ? WHERE id = ?", (p as any).id, this.now(), iid);
      this.log(uid, 'idea', iid, 'promote', `把灵感「${i.title}」变成支线`);
      return p;
    });
  }

  /* ================= 知识库 ================= */

  private note(nid: number): Row {
    const n = this.db.get('SELECT * FROM notes WHERE id = ?', nid);
    if (!n) throw missing('收藏');
    return n;
  }
  private readNote(b: Body) {
    const raw = str(b, 'url', '链接', { min: 1, max: 800 });
    let u: URL;
    try {
      u = new URL(/^[a-z][\w+.-]*:/i.test(raw) ? raw : 'https://' + raw);
    } catch {
      throw bad('链接格式不正确', { field: 'url' });
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw bad('链接只支持 http 或 https', { field: 'url' });
    return {
      url: u.href, title: str(b, 'title', '标题', { max: 120 }), body: str(b, 'body', '说明', { max: 2000 }),
      tag: str(b, 'tag', '标签', { max: 12 }).replace(/^#/, ''),
    };
  }
  notes() {
    return this.db.all('SELECT * FROM notes ORDER BY id DESC LIMIT 1000');
  }
  createNote(b: Body, uid: number) {
    return this.db.tx(() => {
      const n = this.readNote(b);
      const dup = this.db.get('SELECT * FROM notes WHERE url = ?', n.url);
      if (dup) throw new ApiError(409, 'duplicate', `这条链接${this.userName(dup.author_id)}已经收藏过了`, { current: dup });
      const now = this.now();
      const nid = this.db.run('INSERT INTO notes(url,title,body,tag,author_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?)', n.url, n.title, n.body, n.tag, uid, now, now).id;
      this.log(uid, 'note', nid, 'create', `收藏「${n.title || new URL(n.url).hostname}」`);
      return this.note(nid);
    });
  }
  updateNote(nid: number, b: Body, uid: number) {
    return this.db.tx(() => {
      const cur = this.note(nid);
      if (cur.author_id !== uid) throw new ApiError(403, 'author_only', '只能编辑自己收藏的内容');
      if (b.version !== cur.version) throw conflict(cur);
      const n = this.readNote(b);
      if (n.url !== cur.url && this.db.get('SELECT 1 x FROM notes WHERE url = ? AND id <> ?', n.url, nid)) throw new ApiError(409, 'duplicate', '这条链接已经收藏过了');
      this.db.run('UPDATE notes SET url = ?, title = ?, body = ?, tag = ?, version = version + 1, updated_at = ? WHERE id = ?', n.url, n.title, n.body, n.tag, this.now(), nid);
      return this.note(nid);
    });
  }
  deleteNote(nid: number, uid: number) {
    return this.db.tx(() => {
      const n = this.note(nid);
      if (n.author_id !== uid) throw new ApiError(403, 'author_only', '只能删除自己收藏的内容');
      this.db.run('DELETE FROM notes WHERE id = ?', nid);
      this.log(uid, 'note', nid, 'delete', `删除收藏「${n.title || n.url}」`);
      return { ok: true };
    });
  }

  /* ================= 留言 ================= */

  private messageOut = (m: Row) => ({ ...m, pinned: !!m.pinned });

  messages(q: { scope: string; refId?: number; before?: number }, limit = 30) {
    const cond: string[] = ['parent_id IS NULL'], args: number[] = [];
    if (q.scope === 'board') cond.push("scope = 'board'");
    if (q.scope === 'project') cond.push('project_id = ?'), args.push(q.refId!);
    if (q.scope === 'idea') cond.push('idea_id = ?'), args.push(q.refId!);
    const where = cond.join(' AND ');
    const roots = this.db.all(`SELECT * FROM messages WHERE ${where} AND id < ? ORDER BY id DESC LIMIT ?`, ...args, q.before ?? Number.MAX_SAFE_INTEGER, limit + 1);
    const more = roots.length > limit;
    const page = roots.slice(0, limit);
    const pinned = q.before ? [] : this.db.all(`SELECT * FROM messages WHERE ${where} AND pinned = 1 ORDER BY id DESC`, ...args);
    const withReplies = (m: Row) => ({ ...this.messageOut(m), replies: this.db.all('SELECT * FROM messages WHERE parent_id = ? ORDER BY id', m.id).map(this.messageOut) });
    return { pinned: pinned.map(withReplies), items: page.map(withReplies), more };
  }
  recentMessages(limit: number) {
    return this.db.all('SELECT * FROM messages ORDER BY id DESC LIMIT ?', limit).map(this.messageOut);
  }
  post(b: Body, uid: number) {
    return this.db.tx(() => {
      const body = str(b, 'body', '留言内容', { min: 1, max: 4000 });
      let scope = oneOf(b, 'scope', '留言位置', ['board', 'project', 'idea'] as const);
      let projectId = b.project_id == null ? null : this.project(id(b.project_id)).id;
      let ideaId = b.idea_id == null ? null : this.idea(id(b.idea_id)).id;
      let parentId: number | null = null;
      if (b.parent_id != null) {
        const parent = this.db.get('SELECT * FROM messages WHERE id = ?', id(b.parent_id));
        if (!parent) throw missing('要回复的留言');
        parentId = parent.parent_id ?? parent.id;
        scope = parent.scope;
        projectId = scope === 'project' ? parent.project_id : projectId;
        ideaId = scope === 'idea' ? parent.idea_id : ideaId;
      }
      if ((scope === 'project' && !projectId) || (scope === 'idea' && !ideaId)) throw bad('留言缺少所属项目或灵感');
      const mid = this.db.run('INSERT INTO messages(scope,author_id,body,project_id,idea_id,parent_id,created_at) VALUES(?,?,?,?,?,?,?)', scope, uid, body, projectId, ideaId, parentId, this.now()).id;
      return this.messageOut(this.db.get('SELECT * FROM messages WHERE id = ?', mid)!);
    });
  }
  private message(mid: number): Row {
    const m = this.db.get('SELECT * FROM messages WHERE id = ?', mid);
    if (!m) throw missing('留言');
    return m;
  }
  editMessage(mid: number, b: Body, uid: number) {
    return this.db.tx(() => {
      const m = this.message(mid);
      if (m.author_id !== uid) throw new ApiError(403, 'author_only', '只能编辑自己的留言');
      if (b.version !== m.version) throw conflict(this.messageOut(m));
      const body = str(b, 'body', '留言内容', { min: 1, max: 4000 });
      if (body !== m.body) {
        this.db.run('INSERT INTO message_revisions(message_id,body,created_at) VALUES(?,?,?)', mid, m.body, m.edited_at ?? m.created_at);
        this.db.run('UPDATE messages SET body = ?, version = version + 1, edited_at = ? WHERE id = ?', body, this.now(), mid);
      }
      return this.messageOut(this.message(mid));
    });
  }
  messageHistory(mid: number) {
    this.message(mid);
    return this.db.all('SELECT body, created_at FROM message_revisions WHERE message_id = ? ORDER BY id DESC', mid);
  }
  pin(mid: number, b: Body, uid: number) {
    return this.db.tx(() => {
      const m = this.message(mid), pinned = !!b.pinned;
      if (m.parent_id) throw bad('回复不能单独置顶，请置顶原留言');
      if (!!m.pinned !== pinned) {
        this.db.run('UPDATE messages SET pinned = ? WHERE id = ?', pinned ? 1 : 0, mid);
        this.log(uid, 'message', mid, pinned ? 'pin' : 'unpin', pinned ? '置顶了一条留言' : '取消了一条置顶留言');
      }
      return this.messageOut(this.message(mid));
    });
  }
  markRead(b: Body, uid: number) {
    this.db.run('UPDATE users SET last_read_id = MAX(last_read_id, ?) WHERE id = ?', id(b.last_id), uid);
    return { ok: true };
  }

  /* ================= 总览 ================= */

  users() {
    return this.db.all('SELECT id, name, avatar FROM users ORDER BY id');
  }
  overview(uid: number) {
    const me = this.db.get('SELECT * FROM users WHERE id = ?', uid)!;
    return {
      server_time: this.now(),
      me: { id: me.id, name: me.name, username: me.username, avatar: me.avatar, has_pin: !!me.pin_hash, auto_lock_min: me.auto_lock_min, last_read_id: me.last_read_id },
      users: this.users(),
      limit: MAIN_LIMIT,
      projects: this.projects(),
      unread: this.db.get('SELECT COUNT(*) n FROM messages WHERE id > ? AND author_id <> ?', me.last_read_id, uid)!.n,
      messages: this.recentMessages(6),
      idea_titles: this.db.all("SELECT id, title FROM ideas WHERE status = 'open' ORDER BY id DESC LIMIT 40"),
      idea_count: this.db.get("SELECT COUNT(*) n FROM ideas WHERE status = 'open'")!.n,
      note_count: this.db.get('SELECT COUNT(*) n FROM notes')!.n,
    };
  }
}

function eventOut(e: Row) {
  return { ...e, detail: JSON.parse(e.detail) };
}
