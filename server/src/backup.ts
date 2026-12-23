import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { DatabaseSync, backup as sqliteBackup } from 'node:sqlite';

const NAME = /^cabin-\d{8}-\d{6}\.db$/;

/** 打开备份文件，确认结构完整且能读出业务数据 */
export function verifyBackup(file: string) {
  if (!existsSync(file)) throw new Error(`找不到备份文件：${file}`);
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const check = db.prepare('PRAGMA integrity_check').get() as any;
    if (check.integrity_check !== 'ok') throw new Error(`完整性检查未通过：${check.integrity_check}`);
    if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('外键检查未通过');
    const n = (t: string) => (db.prepare(`SELECT COUNT(*) n FROM ${t}`).get() as any).n as number;
    // 旧版本的备份没有知识库表，恢复后启动时会自动升级
    const hasNotes = !!db.prepare("SELECT 1 x FROM sqlite_master WHERE type = 'table' AND name = 'notes'").get();
    const version = db.prepare('PRAGMA user_version').get()!.user_version as number;
    return {
      users: n('users'), projects: n('projects'), milestones: n('milestones'), ideas: n('ideas'),
      notes: hasNotes ? n('notes') : 0, messages: n('messages'), events: n('events'),
      project_maps: version >= 3 ? n('project_maps') : 0,
    };
  } finally {
    db.close();
  }
}

/** 在线热备份：服务运行中也能得到一致的快照 */
export async function makeBackup(dbFile: string, dir: string, keep = 30, now = new Date()) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stamp = now.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const file = join(dir, `cabin-${stamp}.db`), tmp = file + '.part';
  const src = new DatabaseSync(dbFile, { readOnly: true });
  try {
    await sqliteBackup(src, tmp);
  } finally {
    src.close();
  }
  // 备份不携带登录会话：恢复后所有设备重新登录
  const out = new DatabaseSync(tmp);
  out.exec('DELETE FROM sessions; DELETE FROM throttles; DELETE FROM idempotency; PRAGMA journal_mode = DELETE; VACUUM;');
  out.close();
  const counts = verifyBackup(tmp);
  renameSync(tmp, file);
  chmodSync(file, 0o600);
  const all = readdirSync(dir).filter((f) => NAME.test(f)).sort();
  for (const old of all.slice(0, Math.max(0, all.length - keep))) rmSync(join(dir, old));
  return { file, counts };
}

/** 恢复前先验证备份，并把当前数据库另存一份。必须在服务停止时执行 */
export function restoreBackup(file: string, dbFile: string) {
  const counts = verifyBackup(file);
  let saved: string | null = null;
  if (existsSync(dbFile)) {
    const live = new DatabaseSync(dbFile);
    live.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE;');
    live.close();
    saved = `${dbFile}.before-restore-${Date.now()}`;
    copyFileSync(dbFile, saved);
  }
  const tmp = dbFile + '.restoring';
  copyFileSync(file, tmp);
  for (const s of ['-wal', '-shm']) rmSync(dbFile + s, { force: true });
  renameSync(tmp, dbFile);
  chmodSync(dbFile, 0o600);
  return { counts, saved, from: basename(file) };
}
