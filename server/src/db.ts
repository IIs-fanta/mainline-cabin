import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

export const MIGRATIONS: string[] = [
  `
  CREATE TABLE users(
    id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
    avatar TEXT NOT NULL, password_hash TEXT NOT NULL, must_change INTEGER NOT NULL DEFAULT 1,
    pin_hash TEXT, auto_lock_min INTEGER NOT NULL DEFAULT 15, last_read_id INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE sessions(
    id INTEGER PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    csrf TEXT NOT NULL, client TEXT NOT NULL, label TEXT NOT NULL, created_at INTEGER NOT NULL,
    last_active INTEGER NOT NULL, expires_at INTEGER NOT NULL, locked INTEGER NOT NULL DEFAULT 0,
    pin_fails INTEGER NOT NULL DEFAULT 0, pin_until INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE throttles(key TEXT PRIMARY KEY, fails INTEGER NOT NULL, until INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE TABLE idempotency(
    key TEXT NOT NULL, user_id INTEGER NOT NULL, route TEXT NOT NULL, response TEXT NOT NULL, created_at INTEGER NOT NULL,
    PRIMARY KEY(user_id, key)
  );

  CREATE TABLE rules(
    id INTEGER PRIMARY KEY CHECK(id = 1), kind TEXT NOT NULL CHECK(kind IN ('week','month')),
    capacity INTEGER NOT NULL CHECK(capacity BETWEEN 1 AND 6), branch_limit INTEGER NOT NULL CHECK(branch_limit BETWEEN 0 AND 4)
  );
  INSERT INTO rules VALUES(1, 'week', 3, 2);
  CREATE TABLE rule_proposals(
    id INTEGER PRIMARY KEY, kind TEXT NOT NULL, capacity INTEGER NOT NULL, branch_limit INTEGER NOT NULL, note TEXT NOT NULL,
    author_id INTEGER NOT NULL REFERENCES users(id), status TEXT NOT NULL DEFAULT 'open', created_at INTEGER NOT NULL, resolved_at INTEGER
  );
  CREATE TABLE rule_votes(
    proposal_id INTEGER NOT NULL REFERENCES rule_proposals(id), user_id INTEGER NOT NULL REFERENCES users(id),
    agree INTEGER NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(proposal_id, user_id)
  );

  CREATE TABLE projects(
    id INTEGER PRIMARY KEY, title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL CHECK(kind IN ('main','branch')), parent_id INTEGER REFERENCES projects(id),
    serves_milestone_id INTEGER REFERENCES milestones(id),
    lead_id INTEGER NOT NULL REFERENCES users(id),
    status TEXT NOT NULL DEFAULT 'candidate' CHECK(status IN ('candidate','active','frozen','done','archived')),
    why TEXT NOT NULL DEFAULT '', goal TEXT NOT NULL DEFAULT '', done_def TEXT NOT NULL DEFAULT '',
    next_action TEXT NOT NULL DEFAULT '', blocker TEXT NOT NULL DEFAULT '', links TEXT NOT NULL DEFAULT '[]',
    status_reason TEXT NOT NULL DEFAULT '', accept_note TEXT NOT NULL DEFAULT '',
    version INTEGER NOT NULL DEFAULT 1, created_by INTEGER NOT NULL REFERENCES users(id),
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, status_at INTEGER NOT NULL, done_at INTEGER,
    CHECK((kind = 'main' AND parent_id IS NULL) OR (kind = 'branch' AND parent_id IS NOT NULL))
  );
  CREATE INDEX projects_status ON projects(status);
  CREATE TABLE project_members(
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id),
    PRIMARY KEY(project_id, user_id)
  );
  CREATE TABLE milestones(
    id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, title TEXT NOT NULL,
    weight INTEGER NOT NULL DEFAULT 1 CHECK(weight BETWEEN 1 AND 100), sort INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0,
    done_at INTEGER, done_by INTEGER REFERENCES users(id), cancelled INTEGER NOT NULL DEFAULT 0,
    version INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL
  );
  CREATE INDEX milestones_project ON milestones(project_id, sort);

  CREATE TABLE cycles(
    id INTEGER PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, starts_on TEXT NOT NULL, ends_on TEXT NOT NULL,
    capacity INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('active','closed')), review TEXT NOT NULL DEFAULT '',
    opened_by INTEGER NOT NULL REFERENCES users(id), opened_at INTEGER NOT NULL, closed_by INTEGER REFERENCES users(id), closed_at INTEGER
  );
  CREATE UNIQUE INDEX one_active_cycle ON cycles(status) WHERE status = 'active';
  CREATE TABLE cycle_projects(
    cycle_id INTEGER NOT NULL REFERENCES cycles(id), project_id INTEGER NOT NULL REFERENCES projects(id),
    rank INTEGER NOT NULL, joined_at INTEGER NOT NULL, join_reason TEXT NOT NULL DEFAULT '', left_at INTEGER,
    outcome TEXT CHECK(outcome IN ('done','continue','freeze','candidate')), reason TEXT NOT NULL DEFAULT '', percent INTEGER,
    PRIMARY KEY(cycle_id, project_id)
  );

  CREATE TABLE ideas(
    id INTEGER PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', links TEXT NOT NULL DEFAULT '[]',
    author_id INTEGER NOT NULL REFERENCES users(id), status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','promoted','archived')),
    project_id INTEGER REFERENCES projects(id), version INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE TABLE idea_favs(
    idea_id INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id),
    PRIMARY KEY(idea_id, user_id)
  );

  CREATE TABLE messages(
    id INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL CHECK(scope IN ('board','project','idea')),
    author_id INTEGER NOT NULL REFERENCES users(id), body TEXT NOT NULL, project_id INTEGER REFERENCES projects(id),
    idea_id INTEGER REFERENCES ideas(id), parent_id INTEGER REFERENCES messages(id), pinned INTEGER NOT NULL DEFAULT 0,
    version INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, edited_at INTEGER
  );
  CREATE INDEX messages_project ON messages(project_id);
  CREATE INDEX messages_idea ON messages(idea_id);
  CREATE INDEX messages_parent ON messages(parent_id);
  CREATE TABLE message_revisions(
    id INTEGER PRIMARY KEY, message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE, body TEXT NOT NULL, created_at INTEGER NOT NULL
  );

  CREATE TABLE events(
    id INTEGER PRIMARY KEY, actor_id INTEGER NOT NULL REFERENCES users(id), entity TEXT NOT NULL, entity_id INTEGER NOT NULL,
    action TEXT NOT NULL, summary TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL
  );
  CREATE INDEX events_entity ON events(entity, entity_id, id);
  `,
  /* v2：简化为「主线最多三条、支线不限」，取消周期与规则投票；新增知识库 */
  `
  CREATE TABLE projects_v2(
    id INTEGER PRIMARY KEY, title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL CHECK(kind IN ('main','side')),
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','done','dropped')),
    lead_id INTEGER NOT NULL REFERENCES users(id),
    done_def TEXT NOT NULL DEFAULT '', next_action TEXT NOT NULL DEFAULT '', blocker TEXT NOT NULL DEFAULT '',
    links TEXT NOT NULL DEFAULT '[]', status_reason TEXT NOT NULL DEFAULT '', accept_note TEXT NOT NULL DEFAULT '',
    sort REAL NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1, created_by INTEGER NOT NULL REFERENCES users(id),
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, status_at INTEGER NOT NULL, done_at INTEGER
  );
  INSERT INTO projects_v2(id,title,summary,kind,status,lead_id,done_def,next_action,blocker,links,status_reason,accept_note,sort,version,created_by,created_at,updated_at,status_at,done_at)
    SELECT id, title, CASE WHEN summary = '' THEN substr(goal, 1, 200) ELSE summary END,
      CASE WHEN kind = 'main' AND status IN ('active','done','archived') THEN 'main' ELSE 'side' END,
      CASE status WHEN 'done' THEN 'done' WHEN 'archived' THEN 'dropped' ELSE 'active' END,
      lead_id, done_def, next_action, blocker, links, status_reason, accept_note, id, version, created_by, created_at, updated_at, status_at, done_at
    FROM projects;
  UPDATE projects_v2 SET kind = 'side' WHERE kind = 'main' AND status = 'active'
    AND id NOT IN (SELECT id FROM projects_v2 WHERE kind = 'main' AND status = 'active' ORDER BY id LIMIT 3);
  DROP TABLE projects;
  ALTER TABLE projects_v2 RENAME TO projects;
  CREATE INDEX projects_status ON projects(status, kind, sort);
  DROP TABLE cycle_projects; DROP TABLE cycles; DROP TABLE rule_votes; DROP TABLE rule_proposals; DROP TABLE rules;

  CREATE TABLE notes(
    id INTEGER PRIMARY KEY, url TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '', tag TEXT NOT NULL DEFAULT '',
    author_id INTEGER NOT NULL REFERENCES users(id), version INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX notes_url ON notes(url);
  `,
  /* v3：每个项目独立维护一份思路图 */
  `
  CREATE TABLE project_maps(
    project_id INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    doc TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
    updated_by INTEGER REFERENCES users(id), updated_at INTEGER NOT NULL
  );
  `,
];

export type Row = Record<string, any>;

export class Db {
  raw: DatabaseSync;
  private cache = new Map<string, ReturnType<DatabaseSync['prepare']>>();
  private depth = 0;

  constructor(file: string) {
    this.raw = new DatabaseSync(file);
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA synchronous = FULL;');
    const from = this.get('PRAGMA user_version')!.user_version as number;
    if (from > MIGRATIONS.length) throw new Error('数据库版本高于当前程序，请先更新程序');
    // 重建表需要暂时关闭外键（否则删除旧表会级联删除里程碑）；提交前做完整性检查
    this.raw.exec('PRAGMA foreign_keys = OFF');
    for (let v = from; v < MIGRATIONS.length; v++) {
      this.raw.exec('BEGIN IMMEDIATE');
      try {
        this.raw.exec(`${MIGRATIONS[v]} PRAGMA user_version = ${v + 1};`);
        const broken = this.raw.prepare('PRAGMA foreign_key_check').all();
        if (broken.length) throw new Error(`数据库升级到 v${v + 1} 时发现 ${broken.length} 处引用不一致，已撤销升级`);
        this.raw.exec('COMMIT');
      } catch (e) {
        this.raw.exec('ROLLBACK');
        throw e;
      }
    }
    this.raw.exec('PRAGMA foreign_keys = ON');
  }

  private stmt(sql: string) {
    let s = this.cache.get(sql);
    if (!s) this.cache.set(sql, (s = this.raw.prepare(sql)));
    return s;
  }
  get(sql: string, ...args: SQLInputValue[]): Row | undefined {
    return this.stmt(sql).get(...args) as Row | undefined;
  }
  all(sql: string, ...args: SQLInputValue[]): Row[] {
    return this.stmt(sql).all(...args) as Row[];
  }
  run(sql: string, ...args: SQLInputValue[]) {
    const r = this.stmt(sql).run(...args);
    return { changes: Number(r.changes), id: Number(r.lastInsertRowid) };
  }
  /** 同步事务：node:sqlite 是同步的，事务内不会被其他请求插入 */
  tx<T>(fn: () => T): T {
    if (this.depth) return fn();
    this.raw.exec('BEGIN IMMEDIATE');
    this.depth++;
    try {
      const out = fn();
      this.raw.exec('COMMIT');
      return out;
    } catch (e) {
      this.raw.exec('ROLLBACK');
      throw e;
    } finally {
      this.depth--;
    }
  }
  close() {
    this.cache.clear();
    this.raw.close();
  }
}
