import { randomInt } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { hashSecret } from './auth.ts';
import { makeBackup, restoreBackup, verifyBackup } from './backup.ts';
import { loadConfig } from './config.ts';
import { AVATARS } from './core.ts';
import { Db } from './db.ts';
import { seedDemo } from './seed.ts';

/** 默认三位成员；用 init --names 与 --usernames 可以覆盖 */
const NAMES = ['陈天乐', '张荣刚', '姜浩'];
const USERNAMES = ['chentianle', 'zhangronggang', 'jianghao'];
const ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const randomPassword = () => Array.from({ length: 18 }, (_, i) => (i % 6 === 0 && i ? '-' : '') + ALPHABET[randomInt(ALPHABET.length)]).join('');

const HELP = `主线舱管理命令
  init [--names 甲,乙,丙] [--usernames a,b,c]   创建三个成员账号，初始密码只显示一次
  reset-password <账号>                          重置密码并让该成员的所有设备退出
  rename <账号> <新姓名>                         修改成员显示姓名
  users                                          查看成员账号
  seed-demo                                      写入虚构示例数据（仅限没有任何项目时）
  backup [目录] [--keep 30]                      生成并验证一份备份
  verify <备份文件>                              验证备份是否完整
  restore <备份文件> --yes                       恢复备份（请先停止服务）`;

if (existsSync('.env')) process.loadEnvFile('.env');
const [cmd, ...rest] = process.argv.slice(2);
const flag = (n: string) => {
  const i = rest.indexOf('--' + n);
  return i < 0 ? undefined : rest[i + 1] ?? '';
};
const args = rest.filter((a, i) => !a.startsWith('--') && !(rest[i - 1]?.startsWith('--') && rest[i - 1] !== '--yes'));

async function main() {
  // 管理命令不监听网络，允许在未配置域名时使用
  const cfg = loadConfig({ production: false });
  if (cmd === 'verify') return console.log('备份完整：', verifyBackup(resolve(args[0] ?? '')));
  if (cmd === 'backup') {
    const r = await makeBackup(cfg.dbFile, resolve(args[0] ?? join(cfg.dataDir, 'backups')), Number(flag('keep') ?? 30));
    return console.log('备份完成：', r.file, r.counts);
  }
  if (cmd === 'restore') {
    if (!args[0]) throw new Error('请指定备份文件');
    if (!rest.includes('--yes')) throw new Error('恢复会替换当前数据库。确认服务已停止后，加上 --yes 再执行');
    const r = restoreBackup(resolve(args[0]), cfg.dbFile);
    console.log(`已恢复 ${r.from}`, r.counts);
    return r.saved && console.log('恢复前的数据库已另存为：', r.saved);
  }
  if (!['init', 'reset-password', 'rename', 'users', 'seed-demo'].includes(cmd ?? '')) return console.log(HELP);

  const db = new Db(cfg.dbFile);
  try {
    const find = (u?: string) => {
      const user = db.get('SELECT * FROM users WHERE username = ?', u ?? '');
      if (!user) throw new Error(`没有这个账号：${u ?? '（未填写）'}`);
      return user;
    };
    if (cmd === 'init') {
      if (db.get('SELECT 1 x FROM users')) throw new Error('账号已经初始化过。忘记密码请使用 reset-password');
      const names = flag('names')?.split(',').map((s) => s.trim()) ?? NAMES;
      const usernames = flag('usernames')?.split(',').map((s) => s.trim()) ?? USERNAMES;
      if (names.length !== 3 || usernames.length !== 3 || names.some((n) => !n) || new Set(usernames).size !== 3 || usernames.some((u) => !/^[\w.-]{3,40}$/.test(u))) {
        throw new Error('需要三个姓名和三个不同的账号（3–40 位字母、数字、点、横线或下划线）');
      }
      const rows: { name: string; username: string; password: string }[] = [];
      for (let i = 0; i < 3; i++) rows.push({ name: names[i]!, username: usernames[i]!, password: randomPassword() });
      const hashes = await Promise.all(rows.map((r) => hashSecret(r.password)));
      db.tx(() => rows.forEach((r, i) => db.run('INSERT INTO users(username,name,avatar,password_hash,created_at) VALUES(?,?,?,?,?)', r.username, r.name, AVATARS[i]!, hashes[i]!, Date.now())));
      console.log('三个账号已创建。初始密码只显示这一次，请分别私下告知本人，首次登录必须修改：\n');
      for (const r of rows) console.log(`  ${r.name}\t账号 ${r.username}\t初始密码 ${r.password}`);
    }
    if (cmd === 'reset-password') {
      const u = find(args[0]), pw = randomPassword(), h = await hashSecret(pw);
      db.tx(() => {
        db.run('UPDATE users SET password_hash = ?, must_change = 1, pin_hash = NULL WHERE id = ?', h, u.id);
        db.run('DELETE FROM sessions WHERE user_id = ?', u.id);
      });
      console.log(`${u.name} 的新初始密码：${pw}\n所有设备已退出，PIN 已清除，下次登录需要重新设置。`);
    }
    if (cmd === 'rename') {
      const u = find(args[0]);
      if (!args[1] || args[1].length > 20) throw new Error('请填写新姓名（20 字以内）');
      db.run('UPDATE users SET name = ? WHERE id = ?', args[1], u.id);
      console.log(`${u.name} 已改为 ${args[1]}`);
    }
    if (cmd === 'users') console.table(db.all('SELECT username AS 账号, name AS 姓名, must_change AS 待改初始密码, pin_hash IS NOT NULL AS 已设PIN FROM users ORDER BY id').map((r) => ({ ...r })));
    if (cmd === 'seed-demo') {
      seedDemo(db, cfg);
      console.log('虚构示例数据已写入。');
    }
  } finally {
    db.close();
  }
}
main().catch((e) => {
  console.error('操作失败：' + (e instanceof Error ? e.message : e));
  process.exit(1);
});
