import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { createApp } from '../../server/src/app.ts';
import { hashSecret } from '../../server/src/auth.ts';
import { loadConfig } from '../../server/src/config.ts';
import { PASSWORDS } from '../helpers.ts';

const root = resolve(import.meta.dirname, '../..');
const bash = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash';
const openssl = process.platform === 'win32' ? 'C:/Program Files/Git/usr/bin/openssl.exe' : 'openssl';

test('生产模式经 HTTPS 反向代理：登录、实时同步、安全响应头均正常', { skip: !existsSync(openssl) && process.platform === 'win32' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cabin-tls-'));
  execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem')], { stdio: 'pipe', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
  let target = 0;
  const seen: string[] = [];
  const proxy = createServer({ key: readFileSync(join(dir, 'k.pem')), cert: readFileSync(join(dir, 'c.pem')) }, (q, s) => {
    const up = httpRequest({ port: target, host: '127.0.0.1', method: q.method, path: q.url, headers: { ...q.headers, 'x-forwarded-for': q.socket.remoteAddress } }, (r) => { s.writeHead(r.statusCode!, r.headers); r.pipe(s); });
    up.on('error', () => s.destroy());
    s.on('close', () => up.destroy());
    q.pipe(up);
    seen.push(q.url!);
  });
  const port = await new Promise<number>((r) => proxy.listen(0, '127.0.0.1', () => r((proxy.address() as any).port)));
  const origin = `https://localhost:${port}`;
  const app = createApp(loadConfig({ dataDir: join(dir, 'data'), port: 0, quiet: true, production: true, publicOrigin: origin, trustProxy: true }));
  for (const [i, u] of ['alpha', 'bravo', 'charlie'].entries()) app.db.run("INSERT INTO users(username,name,avatar,password_hash,must_change,created_at) VALUES(?,?,'nimbus',?,0,?)", u, '成员' + i, await hashSecret(PASSWORDS[i]!), Date.now());
  target = await app.listen();
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'chrome' });
  try {
    const pages = [];
    for (const i of [0, 1]) {
      const p = await (await browser.newContext({ ignoreHTTPSErrors: true })).newPage();
      const res = await p.goto(origin);
      assert.match(res!.headers()['content-security-policy']!, /default-src 'self'/);
      assert.ok(res!.headers()['strict-transport-security']);
      await p.fill('[name=u]', ['alpha', 'bravo'][i]!); await p.fill('[name=p]', PASSWORDS[i]!); await p.click('button.primary');
      await p.waitForSelector('.mcard');
      pages.push(p);
    }
    const ck = (await pages[0]!.context().cookies())[0]!;
    assert.deepEqual([ck.name, ck.secure, ck.httpOnly, ck.sameSite], ['__Host-cabin', true, true, 'Strict']);
    for (const p of pages) { await p.click('.nav.top >> text=留言'); await p.waitForSelector('.composer'); }
    await pages[0]!.fill('.composer textarea', '经过代理的实时消息');
    await pages[0]!.click('.composer button.primary');
    await pages[1]!.waitForSelector('.post-body:has-text("经过代理的实时消息")');
    assert.ok(seen.includes('/api/stream'));
  } finally {
    await browser.close(); proxy.closeAllConnections(); proxy.close(); await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('安装脚本逻辑（系统命令为桩，非真实 Linux）：检查、安装、更新前备份、失败退回、不碰已有网站', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cabin-install-')), posix = (p: string) => p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d) => '/' + d.toLowerCase());
  const R = posix(dir), bin = join(dir, 'bin'), pkg = join(dir, 'pkg');
  try {
    mkdirSync(bin); mkdirSync(join(dir, 'etc/systemd/system'), { recursive: true }); mkdirSync(join(dir, 'opt')); mkdirSync(join(dir, 'proc'));
    cpSync(join(root, 'server/src'), join(pkg, 'server/src'), { recursive: true });
    cpSync(join(root, 'dist/web'), join(pkg, 'dist/web'), { recursive: true });
    cpSync(join(root, 'deploy'), join(pkg, 'deploy'), { recursive: true });
    cpSync(join(root, 'package.json'), join(pkg, 'package.json'));
    writeFileSync(join(dir, 'etc/os-release'), 'PRETTY_NAME="Stub Linux"\n'); writeFileSync(join(dir, 'proc/meminfo'), 'MemTotal: 1024000 kB\n');
    // 只替换绝对路径前缀，脚本逻辑保持原样
    const f = join(pkg, 'deploy/install.sh');
    writeFileSync(f, readFileSync(f, 'utf8').replace(/(?<![\w.])\/(opt|var\/lib|etc|proc)(?=\/|\s)/g, `${R}/$1`));
    const stub = (n: string, body: string) => { writeFileSync(join(bin, n), `#!/usr/bin/env bash\n${body}\n`); chmodSync(join(bin, n), 0o755); };
    stub('uname', 'case "$1" in -m) echo x86_64;; *) echo Linux;; esac');
    stub('getconf', 'echo "glibc 2.36"');
    stub('ss', `p="\${3##*:}"; p="\${p// /}"; [ "$p" = 443 ] && [ -f "${R}/nginx" ] && echo 'LISTEN 0 511 *:443 *:* users:(("nginx",pid=9,fd=6))'; [ "$p" = 9999 ] && echo 'LISTEN 0 511 *:9999 *:* users:(("other",pid=8,fd=6))'; exit 0`);
    stub('systemctl', `echo "$*" >> "${R}/systemctl.log"; [ "$1" = is-active ] && { [ -f "${R}/started" ]; exit; }; [ "$1" = restart ] && touch "${R}/started"; exit 0`);
    stub('curl', `[ -f "${R}/broken" ] && ! readlink "${R}/opt/mainline-cabin/current" | grep -q "$(cat "${R}/good" 2>/dev/null || echo none)" && exit 22; echo '{"ok":true}'`);
    stub('id', 'case "$1" in -u) echo 0;; -un) echo root;; *) exit 0;; esac');
    stub('install', 'while [ $# -gt 0 ]; do case "$1" in -d) shift;; -m|-o|-g) shift 2;; *) mkdir -p "$1"; shift;; esac; done');
    stub('runuser', 'while [ "$1" != -- ]; do shift; done; shift; exec "$@"');
    for (const n of ['useradd', 'journalctl', 'sleep', 'chmod']) stub(n, 'exit 0');
    for (const n of ['apt-get', 'caddy']) stub(n, `echo "${n} $*" >> "${R}/apt.log"`);
    if (process.platform === 'win32') for (const n of ['xz']) stub(n, 'exit 0');
    const nodeBin = join(dir, 'opt/mainline-cabin/runtime/node-v24.16.0-linux-x64/bin');
    mkdirSync(nodeBin, { recursive: true });
    writeFileSync(join(nodeBin, 'node'), `#!/usr/bin/env bash\nexec "${posix(process.execPath)}" "$@"\n`); chmodSync(join(nodeBin, 'node'), 0o755);
    const run = (...a: string[]) => {
      const r = spawnSync(bash, ['-c', `export PATH="${R}/bin:$PATH" MSYS=winsymlinks:sys; bash "${R}/pkg/deploy/install.sh" ${a.join(' ')}`], { encoding: 'utf8', timeout: 90_000 });
      return { code: r.status, out: r.stdout + r.stderr };
    };
    const conf = (n: string) => readFileSync(join(dir, 'etc/mainline-cabin', n), 'utf8');

    let r = run('--check');
    assert.equal(r.code, 0, r.out); assert.match(r.out, /没有做任何改动/); assert.ok(!existsSync(join(dir, 'etc/mainline-cabin')));
    r = run('--domain', 'cabin.example.com', '--port', '9999');
    assert.notEqual(r.code, 0); assert.match(r.out, /9999 已被 other 使用/);
    r = run();
    assert.match(r.out, /请用 --domain/);

    writeFileSync(join(dir, 'nginx'), '');
    r = run('--domain', 'cabin.example.com', '--install-caddy');
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /443 正由 nginx 使用，没有改动/); assert.match(r.out, /cabin init/);
    assert.ok(!existsSync(join(dir, 'apt.log')), '已有网站时不安装 Caddy');
    assert.match(conf('env'), /PUBLIC_ORIGIN=https:\/\/cabin\.example\.com/);
    assert.ok(!/__\w+__/.test(conf('nginx.conf.example') + conf('Caddyfile.example')));

    // 管理命令使用真实程序：初始化、再更新时应自动备份并沿用原配置
    const cabin = (...a: string[]) => spawnSync(bash, ['-c', `export PATH="${R}/bin:$PATH" MSYS=winsymlinks:sys; "${R}/opt/mainline-cabin/bin/cabin" ${a.join(' ')}`], { encoding: 'utf8' });
    const init = cabin('init');
    assert.equal(init.status, 0, init.stderr); assert.equal(init.stdout.match(/初始密码 \S+/g)!.length, 3);
    assert.notEqual(cabin('init').status, 0, '不会重复初始化');
    r = run();
    assert.equal(r.code, 0, r.out); assert.match(r.out, /更新前备份/); assert.ok(!/cabin init/.test(r.out));
    assert.ok(readdirSync(join(dir, 'var/lib/mainline-cabin/backups')).some((x) => x.endsWith('.db')));

    const cur = () => spawnSync(bash, ['-c', `readlink -f "${R}/opt/mainline-cabin/current"`], { encoding: 'utf8' }).stdout.trim();
    const good = cur();
    writeFileSync(join(dir, 'good'), good.split('/').at(-1)!); writeFileSync(join(dir, 'broken'), '');
    r = run();
    assert.notEqual(r.code, 0); assert.match(r.out, /已退回上一个版本/); assert.equal(cur(), good);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
