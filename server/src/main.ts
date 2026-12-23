import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';

if (existsSync('.env')) process.loadEnvFile('.env');
const cfg = loadConfig();
const app = createApp(cfg);
if (!app.db.get('SELECT 1 x FROM users')) console.warn('还没有成员账号，请先运行：node server/src/cli.ts init');
if (!existsSync(join(cfg.webDir, 'index.html'))) console.warn('没有找到网页构建产物，仅提供接口。请先运行 npm run build');
const port = await app.listen();
console.log(`主线舱已启动：http://${cfg.host}:${port}`);

let closing = false;
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    if (closing) return;
    closing = true;
    await app.close();
    process.exit(0);
  });
}
