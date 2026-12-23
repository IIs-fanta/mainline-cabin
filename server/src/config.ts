import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export interface Config {
  host: string;
  port: number;
  dataDir: string;
  dbFile: string;
  webDir: string;
  /** 形如 https://cabin.example.com；生产环境必填 */
  publicOrigin: string;
  production: boolean;
  trustProxy: boolean;
  timeZone: string;
  secret: Buffer;
  quiet: boolean;
}

const root = resolve(import.meta.dirname, '../..');

export function loadConfig(over: Partial<Config> = {}): Config {
  const env = process.env;
  const production = over.production ?? env.NODE_ENV === 'production';
  const dataDir = resolve(over.dataDir ?? env.DATA_DIR ?? join(root, 'data'));
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const publicOrigin = (over.publicOrigin ?? env.PUBLIC_ORIGIN ?? '').replace(/\/+$/, '');
  if (production && !publicOrigin.startsWith('https://')) {
    throw new Error('生产环境必须设置 PUBLIC_ORIGIN，且以 https:// 开头');
  }
  return {
    host: over.host ?? env.HOST ?? '127.0.0.1',
    port: over.port ?? Number(env.PORT ?? 8787),
    dataDir,
    dbFile: over.dbFile ?? join(dataDir, 'cabin.db'),
    webDir: resolve(over.webDir ?? env.WEB_DIR ?? join(root, 'dist/web')),
    publicOrigin,
    production,
    trustProxy: over.trustProxy ?? env.TRUST_PROXY === '1',
    timeZone: over.timeZone ?? env.CABIN_TZ ?? 'Asia/Shanghai',
    secret: over.secret ?? loadSecret(dataDir),
    quiet: over.quiet ?? false,
  };
}

/** PIN 与会话摘要使用的服务器密钥。丢失只会让 PIN 与会话失效，需要用密码重新登录。 */
function loadSecret(dataDir: string): Buffer {
  const file = join(dataDir, 'secret.key');
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
  const key = Buffer.from(readFileSync(file, 'utf8').trim(), 'hex');
  if (key.length !== 32) throw new Error(`密钥文件损坏：${file}`);
  return key;
}
