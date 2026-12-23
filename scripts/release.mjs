// 生成可上传的发布包：只含运行所需文件，不含数据、凭据、测试与依赖目录
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', 'web'], { stdio: 'inherit' });
mkdirSync('release', { recursive: true });
for (const f of readdirSync('deploy')) if (f.endsWith('.sh') && readFileSync(`deploy/${f}`).includes('\r')) throw new Error(`${f} 含有 Windows 换行，请转换为 LF`);
const out = `release/mainline-cabin-${version}.tar.gz`;
execFileSync('tar', ['-czf', out, 'package.json', 'server/src', 'dist/web', 'deploy']);
console.log('发布包：' + out);
