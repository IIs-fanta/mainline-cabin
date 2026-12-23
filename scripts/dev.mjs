// 同时启动接口与网页开发服务器
import { spawn } from 'node:child_process';
const run = (args) => spawn(process.execPath, args, { stdio: 'inherit' });
const kids = [run(['--watch', 'server/src/main.ts']), run(['node_modules/vite/bin/vite.js', 'web'])];
for (const k of kids) k.on('exit', () => { kids.forEach((x) => x.kill()); process.exit(); });
