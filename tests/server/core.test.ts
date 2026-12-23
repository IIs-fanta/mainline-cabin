import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { join } from 'node:path';
import { readdirSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { makeBackup, restoreBackup, verifyBackup } from '../../server/src/backup.ts';
import { progressOf } from '../../server/src/core.ts';
import { Db, MIGRATIONS } from '../../server/src/db.ts';
import { seedDemo } from '../../server/src/seed.ts';
import { type Client, boot } from '../helpers.ts';

let t: Awaited<ReturnType<typeof boot>>, a: Client, b: Client, c: Client;
beforeEach(async () => {
  t = await boot();
  [a, b, c] = [await t.login(0), await t.login(1), await t.login(2)];
});
afterEach(() => t.stop());

const get = async (id: number) => (await a.get('/projects/' + id)).data.project;
const mains = async () => (await a.get('/overview')).data.projects.filter((p: any) => p.status === 'active' && p.kind === 'main').map((p: any) => p.title);
const threeMains = async () => [await a.ready('主线一', { kind: 'main' }), await a.ready('主线二', { kind: 'main' }), await a.ready('主线三', { kind: 'main' })];

describe('主线最多三条，支线不限', () => {
  test('第四条主线被服务器拒绝，并列出占用位置的主线；支线可以随便加', async () => {
    await threeMains();
    const r = await b.post('/projects', { title: '第四条主线', kind: 'main' });
    assert.equal(r.status, 409);
    assert.equal(r.code, 'main_full');
    assert.equal(r.data.error.holding.length, 3);
    for (let i = 0; i < 12; i++) await b.ready('支线' + i);
    const o = (await a.get('/overview')).data;
    assert.equal(o.limit, 3);
    assert.equal(o.projects.filter((p: any) => p.kind === 'side').length, 12);
    assert.equal((await a.post('/projects', { title: '默认就是支线' })).data.kind, 'side');
  });

  test('主线未满时，支线可以直接升为主线', async () => {
    const [m1] = [await a.ready('主线一', { kind: 'main' })];
    const s = await b.ready('支线');
    const up = await b.ok(b.post(`/projects/${s.id}/promote`, {}));
    assert.equal(up.kind, 'main');
    assert.deepEqual(await mains(), [m1.title, '支线']);
    assert.equal((await b.post(`/projects/${s.id}/promote`, {})).code, 'bad_state', '已经是主线');
  });

  test('主线已满时升为主线：必须选一条换下并写原因，接替原来的位置', async () => {
    const [, m2] = await threeMains();
    const s = await b.ready('想做的支线');
    assert.equal((await b.post(`/projects/${s.id}/promote`, {})).code, 'main_full');
    assert.equal((await b.post(`/projects/${s.id}/promote`, { swap_out_id: m2.id })).status, 400, '必须写原因');
    await b.ok(b.post(`/projects/${s.id}/promote`, { swap_out_id: m2.id, reason: '等零件' }));
    assert.deepEqual(await mains(), ['主线一', '想做的支线', '主线三'], '接替第二条的位置');
    const out = await get(m2.id);
    assert.equal(out.kind, 'side');
    assert.equal(out.blocker, '等零件');
    const ev = (await a.get('/projects/' + m2.id)).data.events[0];
    assert.deepEqual([ev.action, ev.actor_id, ev.reason], ['demote', 2, '等零件']);
  });

  test('主线遇到困难换成支线：需要原因，可以指定一条支线顶上', async () => {
    const [m1] = await threeMains();
    const s = await c.ready('顶上的支线');
    assert.equal((await c.post(`/projects/${m1.id}/demote`, {})).status, 400);
    const m3 = (await a.get('/overview')).data.projects.find((p: any) => p.title === '主线三');
    assert.equal((await c.post(`/projects/${m1.id}/demote`, { reason: '卡住了', replace_with_id: m3.id })).status, 400, '只能由支线接替');
    assert.equal((await get(m1.id)).kind, 'main', '失败时整体回滚');
    await c.ok(c.post(`/projects/${m1.id}/demote`, { reason: '卡住了', replace_with_id: s.id }));
    assert.deepEqual(await mains(), ['顶上的支线', '主线二', '主线三']);
    await c.ok(c.post(`/projects/${(await a.get('/overview')).data.projects.find((p: any) => p.title === '主线二').id}/demote`, { reason: '先放一放' }));
    assert.equal((await mains()).length, 2, '不指定接替时空出一个位置');
  });

  test('三人同时把支线升为最后一个空位，只有一个成功', async () => {
    await a.ready('主线一', { kind: 'main' }); await a.ready('主线二', { kind: 'main' });
    const xs = [await a.ready('抢占甲'), await b.ready('抢占乙'), await c.ready('抢占丙')];
    const rs = await Promise.all([a, b, c].map((u, i) => u.post(`/projects/${xs[i].id}/promote`, {})));
    assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409, 409]);
    assert.equal((await mains()).length, 3);
  });

  test('把一条主线排到第一位', async () => {
    const [, , m3] = await threeMains();
    await b.ok(b.post(`/projects/${m3.id}/focus`, {}));
    assert.deepEqual(await mains(), ['主线三', '主线一', '主线二']);
  });
});

describe('完成、搁置与拿回', () => {
  test('完成后让出主线位置；完成的项目不能再改里程碑；拿回来先作为支线', async () => {
    const [m1] = await threeMains();
    await b.ok(b.patch('/milestones/' + m1.milestones[0].id, { version: 1, done: true }));
    const done = await b.ok(b.post(`/projects/${m1.id}/complete`, { note: '提前达到目标' }));
    assert.deepEqual([done.status, done.accept_note, done.progress.stage], ['done', '提前达到目标', 'done']);
    assert.equal((await mains()).length, 2);
    assert.equal((await a.patch('/milestones/' + m1.milestones[1].id, { version: 1, done: true })).code, 'bad_state');
    assert.equal((await a.post(`/projects/${m1.id}/complete`, {})).code, 'bad_state');
    const back = await a.ok(a.post(`/projects/${m1.id}/reopen`, { reason: '还有收尾工作' }));
    assert.deepEqual([back.status, back.kind, back.done_at], ['active', 'side', null]);
  });

  test('搁置不需要原因也可以；搁置后可以拿回来', async () => {
    const s = await a.ready('暂时不做');
    const d = await b.ok(b.post(`/projects/${s.id}/drop`, {}));
    assert.equal(d.status, 'dropped');
    assert.equal((await b.post(`/projects/${s.id}/promote`, {})).code, 'bad_state');
    assert.equal((await c.ok(c.post(`/projects/${s.id}/reopen`, {}))).status, 'active');
  });
});

describe('进度与里程碑', () => {
  test('按权重计算；没有里程碑显示待规划；全部勾选可以收尾', () => {
    const m = (weight: number, done = 0, cancelled = 0) => ({ weight, done, cancelled });
    assert.equal(progressOf('active', []).stage, 'unplanned');
    assert.equal(progressOf('active', []).percent, null);
    assert.equal(progressOf('active', [m(1, 1), m(3)]).percent, 25);
    assert.equal(progressOf('active', [m(1, 1), m(3, 0, 1)]).stage, 'awaiting');
    assert.equal(progressOf('active', [m(99, 1), m(1), m(1)]).percent, 98, '向下取整，不提前显示 100%');
    assert.equal(progressOf('done', [m(1)]).stage, 'done');
  });

  test('勾选、增删、改名、调权重都会更新进度并记入动态', async () => {
    const p = await a.ready('里程碑项目');
    let r = await b.ok(b.patch('/milestones/' + p.milestones[0].id, { version: 1, done: true }));
    assert.equal(r.progress.percent, 50);
    r = await a.ok(a.post(`/projects/${p.id}/milestones`, { title: '新增阶段', weight: 2 }));
    assert.equal(r.progress.percent, 25);
    r = await a.ok(a.patch('/milestones/' + p.milestones[1].id, { version: 1, title: '阶段二改名', weight: 3 }));
    assert.equal(r.milestones[1].title, '阶段二改名');
    r = await a.ok(a.post(`/milestones/${p.milestones[1].id}/cancel`, {}));
    assert.equal(r.milestones.length, 2, '删除的里程碑不再返回');
    assert.equal((await a.patch('/milestones/' + p.milestones[0].id, { version: 1, done: false })).code, 'conflict', '过期版本');
    const feed = (await c.get('/activity')).data.items.map((e: any) => e.action);
    assert.deepEqual(feed.slice(0, 4), ['milestone_cancel', 'milestone_edit', 'milestone_add', 'milestone_done']);
  });
});

describe('知识库', () => {
  test('收藏链接：补全协议、拒绝危险链接、重复收藏会提示', async () => {
    const n = await a.ok(a.post('/notes', { url: 'example.com/post/1', title: '好文章', body: '值得一看', tag: '#前端' }));
    assert.deepEqual([n.url, n.tag], ['https://example.com/post/1', '前端']);
    assert.equal((await a.post('/notes', { url: 'javascript:alert(1)' })).status, 400);
    assert.equal((await a.post('/notes', { url: '' })).status, 400);
    const dup = await b.post('/notes', { url: 'https://example.com/post/1' });
    assert.equal(dup.code, 'duplicate');
    assert.equal(dup.data.error.current.id, n.id);
    assert.match(dup.data.error.message, /测试甲已经收藏过/);
    assert.equal((await c.get('/notes')).data.length, 1);
    assert.equal((await a.get('/overview')).data.note_count, 1);
  });

  test('只有收藏的人能编辑和删除；同时编辑会冲突', async () => {
    const n = await a.ok(a.post('/notes', { url: 'https://example.com/a' }));
    assert.equal((await b.patch('/notes/' + n.id, { version: 1, url: n.url, title: '改别人的' })).code, 'author_only');
    assert.equal((await b.call('DELETE', '/notes/' + n.id)).code, 'author_only');
    await a.ok(a.patch('/notes/' + n.id, { version: 1, url: n.url, title: '新标题' }));
    assert.equal((await a.patch('/notes/' + n.id, { version: 1, url: n.url, title: '旧版本' })).code, 'conflict');
    await a.ok(a.call('DELETE', '/notes/' + n.id));
    assert.equal((await a.get('/notes')).data.length, 0);
  });
});

describe('协作与数据一致性', () => {
  test('同时编辑：后保存的人收到冲突和最新内容，不会覆盖', async () => {
    const p = await a.ready('共同编辑');
    const [r1, r2] = await Promise.all([a.patch('/projects/' + p.id, { version: 1, summary: '甲的版本' }), b.patch('/projects/' + p.id, { version: 1, summary: '乙的版本' })]);
    const win = r1.status === 200 ? r1 : r2, lose = r1.status === 200 ? r2 : r1;
    assert.equal(win.status, 200);
    assert.equal(lose.code, 'conflict');
    assert.equal(lose.data.error.current.summary, win.data.summary);
  });

  test('重复提交只生效一次', async () => {
    const h = { 'idempotency-key': 'retry-key-0001' };
    const rs = await Promise.all([1, 2, 3].map(() => a.post('/messages', { scope: 'board', body: '只发一次' }, h)));
    assert.equal(new Set(rs.map((r) => r.data.id)).size, 1);
    assert.equal((await b.get('/messages')).data.items.length, 1);
    await b.ok(b.post('/messages', { scope: 'board', body: '别人用同一标识不受影响' }, h));
    assert.equal((await b.get('/messages')).data.items.length, 2);
  });

  test('三人看到同一份留言；只能编辑自己的；历史可查；未读独立', async () => {
    const m = await a.ok(a.post('/messages', { scope: 'board', body: '<img src=x onerror=alert(1)>' }));
    const r = await b.ok(b.post('/messages', { scope: 'board', parent_id: m.id, body: '回复' }));
    for (const u of [a, b, c]) assert.equal((await u.get('/messages')).data.items[0].replies[0].id, r.id);
    assert.equal((await b.patch('/messages/' + m.id, { version: 1, body: '改别人的' })).code, 'author_only');
    await a.ok(a.patch('/messages/' + m.id, { version: 1, body: '更正后的内容' }));
    assert.equal((await a.patch('/messages/' + m.id, { version: 1, body: '过期版本' })).code, 'conflict');
    assert.match((await c.get(`/messages/${m.id}/history`)).data[0].body, /onerror/);
    assert.deepEqual(await Promise.all([a, b, c].map(async (u) => (await u.get('/overview')).data.unread)), [1, 1, 2]);
    await c.ok(c.post('/messages/read', { last_id: r.id }));
    assert.deepEqual(await Promise.all([b, c].map(async (u) => (await u.get('/overview')).data.unread)), [1, 0]);
    await b.ok(b.post(`/messages/${m.id}/pin`, { pinned: true }));
    assert.equal((await c.get('/messages')).data.pinned.length, 1);
  });

  test('灵感：只有记下的人能改；「想做」各自独立；变成支线不占主线位置', async () => {
    await threeMains();
    const i = await a.ok(a.post('/ideas', { title: '会飞的伞', body: '完整想法', links: [{ label: '参考', url: 'https://example.com/a' }] }));
    assert.equal((await b.patch('/ideas/' + i.id, { version: 1, title: '改掉', body: '' })).code, 'author_only');
    assert.equal((await a.post('/ideas', { title: '坏链接', links: [{ url: 'javascript:alert(1)' }] })).status, 400);
    await a.ok(a.patch('/ideas/' + i.id, { version: 1, title: '会飞的雨伞', body: '新想法', links: [] }));
    assert.equal((await c.get('/ideas/' + i.id)).data.events[0].detail.before.body, '完整想法');
    await b.ok(b.post(`/ideas/${i.id}/fav`, { fav: true }));
    await c.ok(c.post(`/ideas/${i.id}/fav`, { fav: true }));
    const seen = (await a.get('/ideas')).data[0];
    assert.deepEqual([seen.fav, seen.fans], [false, [2, 3]]);
    const p = await b.ok(b.post(`/ideas/${i.id}/promote`));
    assert.deepEqual([p.status, p.kind], ['active', 'side']);
    assert.equal((await b.post(`/ideas/${i.id}/promote`)).code, 'bad_state');
  });

  test('输入校验：超长、错误类型与错误编号', async () => {
    assert.equal((await a.post('/projects', { title: 'x'.repeat(61) })).status, 400);
    assert.equal((await a.post('/projects', { title: ['数组'] })).status, 400);
    assert.equal((await a.post('/projects', { title: '类型不对', kind: 'branch' })).status, 400);
    assert.equal((await a.post('/projects', { title: '成员不存在', lead_id: 99 })).status, 400);
    assert.equal((await a.get('/projects/999')).status, 404);
    assert.equal((await a.post('/messages', { scope: 'board', body: '长'.repeat(300_000) })).status, 413);
  });
});

describe('项目思路图', () => {
  const path = '/projects/1/map';
  const root = { id: 'root', parent: null, text: '试验平台', note: '', state: 'idea', collapsed: false };
  const child = { ...root, id: 'abc', parent: 'root', text: '用甲方案', state: 'chosen', note: '<b>纯文本</b>' };
  const body = { version: 0, doc: { nodes: [root, child] } };

  test('读写要求登录和解锁，写入检查 CSRF，项目必须存在', async () => {
    assert.equal((await t.client().get(path)).status, 401);
    assert.equal((await t.client().call('PUT', path, body)).status, 401);
    assert.equal((await a.call('PUT', path, body, { 'x-csrf': '' })).code, 'csrf');
    assert.equal((await a.get(path)).status, 404);
    assert.equal((await a.call('PUT', path, body)).status, 404);
    await a.post('/auth/lock');
    assert.equal((await a.get(path)).status, 423);
    assert.equal((await a.call('PUT', path, body)).status, 423);
  });

  test('按版本提交，首次写入也检查冲突，记录动态，改名同步，备份可校验', async () => {
    const p = await a.ready(root.text);
    const initial = await a.ok(a.get(path));
    assert.equal(initial.version, 0);
    assert.deepEqual(initial.doc.nodes, [root]);
    assert.equal(t.app.db.all('SELECT * FROM project_maps').length, 0);
    const first = await a.ok(a.call('PUT', path, body));
    assert.equal(first.version, 1);
    assert.deepEqual(first.doc, body.doc);
    assert.equal(first.updated_by, 1);
    const stale = await b.call('PUT', path, { ...body, doc: initial.doc });
    assert.equal(stale.status, 409);
    assert.equal(stale.code, 'conflict');
    assert.deepEqual(stale.data.error.current, first);
    assert.deepEqual(await c.ok(c.get(path)), first);
    assert.equal(t.app.db.get("SELECT COUNT(*) n FROM events WHERE entity='project' AND entity_id=? AND action='map_edit'", p.id)!.n, 1);
    const second = await b.ok(b.call('PUT', path, { version: 1, doc: { nodes: [{ ...child, collapsed: true }, root] } }));
    assert.equal(second.version, 2);
    assert.equal((await a.call('PUT', path, { ...body, version: 1 })).status, 409);
    await a.ok(a.patch('/projects/1', { version: p.version, title: '新项目名' }));
    assert.equal((await c.ok(c.get(path))).doc.nodes[1].text, '新项目名');
    const backup = await makeBackup(t.cfg.dbFile, join(t.dir, 'maps'));
    assert.equal(backup.counts.project_maps, 1);
  });

  test('拒绝多根、环、悬空引用、重复编号、非法字段、过长和过大的图', async () => {
    await a.ready(root.text);
    const many = (count: number, note = '') => [root, ...Array.from({ length: count }, (_, i) => ({ ...child, id: 'n' + i, note }))];
    const invalid = [
      [], [root, { ...child, parent: null }], [child], [child, root, child], [root, { ...child, parent: 'none' }],
      [root, { ...child, parent: 'abc' }], [root, { ...child, parent: 'b' }, { ...child, id: 'b', parent: 'abc' }],
      ...[{ other: true }, { text: ' ' }, { text: '字'.repeat(121) }, { note: '长'.repeat(1001) }, { note: 2 },
        { id: 5 }, { parent: false }, { state: 'bad' }, { collapsed: 1 }].map(patch => [root, { ...child, ...patch }]),
      many(300), many(70, '长'.repeat(1000)),
    ];
    for (const doc of [null, [], {}, { nodes: [root], extra: 1 }, ...invalid.map(nodes => ({ nodes }))]) {
      assert.equal((await a.call('PUT', path, { version: 0, doc })).status, 400);
    }
    for (const patch of [{ version: '0' }, { version: -1 }, { extra: true }]) {
      assert.equal((await a.call('PUT', path, { ...body, ...patch })).status, 400);
    }
    assert.equal((await a.ok(a.call('PUT', path, { version: 0, doc: { nodes: many(299) } }))).doc.nodes.length, 300);
  });

  test('v2 备份可读，升级到 v3 保留项目并启用导图级联删除', () => {
    const file = join(t.dir, 'v2.db');
    const old = new DatabaseSync(file);
    old.exec('PRAGMA foreign_keys=OFF;' + MIGRATIONS.slice(0, 2).join('\n') + 'PRAGMA user_version=2;');
    old.exec("INSERT INTO users(id,username,name,avatar,password_hash,created_at) VALUES(1,'u','成员','nimbus','x',1)");
    old.exec("INSERT INTO projects(title,kind,lead_id,created_by,created_at,updated_at,status_at) VALUES('保留项目','side',1,1,1,1,1)");
    old.close();
    assert.equal(verifyBackup(file).project_maps, 0);
    const db = new Db(file);
    try {
      assert.equal(db.get('PRAGMA user_version')!.user_version, 3);
      assert.equal(db.get('SELECT title FROM projects')!.title, '保留项目');
      db.run('INSERT INTO project_maps(project_id,doc,updated_by,updated_at) VALUES(1,?,1,1)', JSON.stringify(body.doc));
      assert.equal(db.get('SELECT version FROM project_maps')!.version, 1);
      db.run('DELETE FROM projects WHERE id=1');
      assert.equal(db.all('SELECT * FROM project_maps').length, 0);
    } finally { db.close(); }
  });
});

test('旧版数据库自动升级：里程碑与留言保留，超出的主线变为支线，周期表移除', () => {
  const file = join(t.dir, 'old.db');
  const old = new DatabaseSync(file);
  old.exec('PRAGMA foreign_keys = ON;' + MIGRATIONS[0] + ' PRAGMA user_version = 1;');
  old.exec("INSERT INTO users(id,username,name,avatar,password_hash,created_at) VALUES(1,'u','成员','nimbus','x',1)");
  const P = (id: number, kind: string, status: string, parent: number | null = null) =>
    old.exec(`INSERT INTO projects(id,title,kind,parent_id,lead_id,status,goal,created_by,created_at,updated_at,status_at) VALUES(${id},'项目${id}','${kind}',${parent ?? 'NULL'},1,'${status}','目标${id}',1,1,1,1)`);
  P(1, 'main', 'active'); P(2, 'main', 'active'); P(3, 'main', 'active'); P(4, 'main', 'active'); P(5, 'branch', 'active', 1);
  P(6, 'main', 'candidate'); P(7, 'main', 'frozen'); P(8, 'main', 'done'); P(9, 'main', 'archived');
  for (let i = 1; i <= 9; i++) old.exec(`INSERT INTO milestones(project_id,title,sort,created_at) VALUES(${i},'阶段',1,1)`);
  old.exec("INSERT INTO messages(scope,author_id,body,project_id,created_at) VALUES('project',1,'讨论',1,1)");
  old.exec("INSERT INTO cycles(kind,title,starts_on,ends_on,capacity,status,opened_by,opened_at) VALUES('week','第一周','2031-01-01','2031-01-07',3,'active',1,1)");
  old.close();

  const db = new Db(file);
  const rows = db.all('SELECT id, kind, status, summary FROM projects ORDER BY id');
  assert.deepEqual(rows.map((r) => `${r.kind}/${r.status}`), ['main/active', 'main/active', 'main/active', 'side/active', 'side/active', 'side/active', 'side/active', 'main/done', 'main/dropped']);
  assert.equal(rows[0]!.summary, '目标1', '没有简述时用原来的目标');
  assert.equal(db.get('SELECT COUNT(*) n FROM milestones')!.n, 9);
  assert.equal(db.get('SELECT COUNT(*) n FROM messages')!.n, 1);
  assert.equal(db.get("SELECT COUNT(*) n FROM sqlite_master WHERE name IN ('cycles','rules','cycle_projects')")!.n, 0);
  assert.ok(db.get("SELECT 1 x FROM sqlite_master WHERE name = 'notes'"));
  assert.equal(db.all('PRAGMA foreign_key_check').length, 0);
  assert.equal(db.get('PRAGMA foreign_keys')!.foreign_keys, 1, '升级后重新开启外键');
  db.close();
});

test('备份可在运行中生成，损坏会被发现，恢复后数据一致且需要重新登录', async () => {
  const p = await a.ready('备份前的项目');
  await a.ok(a.post('/notes', { url: 'https://example.com/backup' }));
  const dir = join(t.dir, 'backups');
  const { file, counts } = await makeBackup(t.cfg.dbFile, dir);
  assert.deepEqual([counts.projects, counts.notes], [1, 1]);
  await a.ready('备份后的项目');
  const target = join(t.dir, 'restored.db');
  new Db(target).close();
  const r = restoreBackup(file, target);
  assert.ok(r.saved);
  const db = new Db(target);
  assert.deepEqual(db.all('SELECT title FROM projects').map((x) => x.title), [p.title]);
  assert.equal(db.get('SELECT COUNT(*) n FROM sessions')!.n, 0);
  db.close();
  const broken = join(t.dir, 'broken.db');
  writeFileSync(broken, Buffer.alloc(8192, 7));
  assert.throws(() => verifyBackup(broken));
  assert.throws(() => restoreBackup(broken, target));
  for (let i = 1; i <= 4; i++) await makeBackup(t.cfg.dbFile, dir, 3, new Date(Date.now() + i * 1000));
  assert.equal(readdirSync(dir).length, 3);
});

test('示例数据通过正式业务规则写入', () => {
  seedDemo(t.app.db, t.cfg);
  assert.equal(t.app.db.get("SELECT COUNT(*) n FROM projects WHERE status='active' AND kind='main'")!.n, 3);
  assert.ok(t.app.db.get('SELECT COUNT(*) n FROM notes')!.n > 0);
  assert.throws(() => seedDemo(t.app.db, t.cfg));
});
