#!/usr/bin/env bash
# 首次安装与后续更新共用。只写入自己的目录和自己的 systemd 单元，
# 不修改系统 Node、防火墙、已有网站或已有反向代理配置。
#   sudo bash deploy/install.sh --domain cabin.example.com [--port 8787] [--install-caddy]
#   sudo bash deploy/install.sh --check            只检查环境，不做任何改动
set -euo pipefail

NODE_VERSION=v24.16.0
BASE=/opt/mainline-cabin
DATA=/var/lib/mainline-cabin
CONF=/etc/mainline-cabin
SVC=mainline-cabin
USER_NAME=cabin
DOMAIN='' PORT='' CADDY=0 CHECK=0
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

say() { printf '\n%s\n' "$*"; }
die() { printf '\n停止：%s\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --domain) DOMAIN="${2:-}"; shift 2 ;;
    --port) PORT="${2:-}"; shift 2 ;;
    --install-caddy) CADDY=1; shift ;;
    --check) CHECK=1; shift ;;
    *) die "不认识的参数 $1" ;;
  esac
done

listener() { ss -H -ltnp "sport = :$1" 2>/dev/null | head -n 1; }
listener_name() { listener "$1" | sed -n 's/.*users:(("\([^"]*\)".*/\1/p'; }

# ---------- 只读检查 ----------
[ "$(uname -s)" = Linux ] || die '需要 Linux'
command -v systemctl >/dev/null || die '没有 systemd，请改用 deploy/docker-compose.yml'
for c in ss curl tar xz sha256sum runuser; do command -v "$c" >/dev/null || die "缺少命令 $c，请先用系统包管理器安装"; done
case "$(uname -m)" in x86_64) ARCH=x64 ;; aarch64) ARCH=arm64 ;; *) die "不支持的架构 $(uname -m)" ;; esac
GLIBC="$(getconf GNU_LIBC_VERSION 2>/dev/null | awk '{print $2}')"
[ -n "$GLIBC" ] && [ "$(printf '2.28\n%s\n' "$GLIBC" | sort -V | head -n 1)" = 2.28 ] || die "系统 glibc 版本是 ${GLIBC:-未知}，Node 24 需要 2.28 以上（CentOS 7 请改用 deploy/docker-compose.yml）"

OLD_ENV="$CONF/env"
if [ -f "$OLD_ENV" ]; then
  [ -n "$DOMAIN" ] || DOMAIN="$(sed -n 's#^PUBLIC_ORIGIN=https://##p' "$OLD_ENV")"
  [ -n "$PORT" ] || PORT="$(sed -n 's/^PORT=//p' "$OLD_ENV")"
fi
PORT="${PORT:-8787}"
[[ "$PORT" =~ ^[0-9]+$ ]] && [ "$PORT" -ge 1024 ] && [ "$PORT" -le 65535 ] || die '端口需要在 1024–65535 之间'

RUNNING=0
systemctl is-active --quiet "$SVC" && RUNNING=1
echo "系统：$(. /etc/os-release && echo "$PRETTY_NAME")，$ARCH，glibc $GLIBC"
echo "内存：$(awk '/MemTotal/{printf "%d MB", $2/1024}' /proc/meminfo)，$(df -h --output=avail /opt | tail -n 1 | xargs) 可用磁盘"
echo "80 端口：$(listener_name 80 || true)$( [ -n "$(listener 80)" ] || echo 空闲 )"
echo "443 端口：$(listener_name 443 || true)$( [ -n "$(listener 443)" ] || echo 空闲 )"
if [ -n "$(listener "$PORT")" ] && [ "$RUNNING" = 0 ]; then die "端口 $PORT 已被 $(listener_name "$PORT") 使用。请用 --port 换一个，不会占用现有服务的端口"; fi
echo "应用端口：$PORT（只监听 127.0.0.1）"
if [ "$CHECK" = 1 ]; then say '检查完成，没有做任何改动。'; exit 0; fi

[ "$(id -u)" = 0 ] || die '安装需要 root 权限'
[[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || die '请用 --domain 指定已解析到本机的域名'
[ -f "$SRC/server/src/main.ts" ] && [ -f "$SRC/dist/web/index.html" ] || die '发布包不完整，请使用 npm run release 生成的压缩包'

# ---------- 运行环境：私有目录，不影响系统里的 Node ----------
NODE_DIR="$BASE/runtime/node-$NODE_VERSION-linux-$ARCH"
if [ ! -x "$NODE_DIR/bin/node" ]; then
  say "下载 Node $NODE_VERSION 到 $BASE/runtime"
  TMP="$(mktemp -d)"
  trap 'rm -rf -- "$TMP"' EXIT
  F="node-$NODE_VERSION-linux-$ARCH.tar.xz"
  curl -fsSL --retry 3 -o "$TMP/$F" "https://nodejs.org/dist/$NODE_VERSION/$F"
  curl -fsSL --retry 3 -o "$TMP/SHASUMS256.txt" "https://nodejs.org/dist/$NODE_VERSION/SHASUMS256.txt"
  (cd "$TMP" && grep " $F\$" SHASUMS256.txt | sha256sum -c -) || die 'Node 校验失败'
  mkdir -p "$BASE/runtime"
  tar -xJf "$TMP/$F" -C "$BASE/runtime"
fi

id "$USER_NAME" >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin "$USER_NAME"
install -d -m 700 -o "$USER_NAME" -g "$USER_NAME" "$DATA" "$DATA/backups"
install -d -m 755 "$CONF" "$BASE/releases" "$BASE/bin"

# ---------- 更新前先备份 ----------
PREV="$(readlink -f "$BASE/current" 2>/dev/null || true)"
if [ -f "$DATA/cabin.db" ] && [ -x "$BASE/bin/cabin" ]; then
  say '更新前备份'
  "$BASE/bin/cabin" backup "$DATA/backups"
fi

# ---------- 放置新版本 ----------
REL="$BASE/releases/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$REL/server" "$REL/dist"
cp -r "$SRC/server/src" "$REL/server/src"
cp -r "$SRC/dist/web" "$REL/dist/web"
cp "$SRC/package.json" "$REL/package.json"
chmod -R u=rwX,go=rX "$REL"

cat > "$CONF/env" <<EOF
NODE_ENV=production
PUBLIC_ORIGIN=https://$DOMAIN
HOST=127.0.0.1
PORT=$PORT
DATA_DIR=$DATA
TRUST_PROXY=1
CABIN_TZ=Asia/Shanghai
EOF
chmod 644 "$CONF/env"

cat > "$BASE/bin/cabin" <<EOF
#!/usr/bin/env bash
# 管理命令：以服务账号身份运行，确保数据文件权限正确
set -euo pipefail
set -a; . "$CONF/env"; set +a
cd "$BASE/current"
[ "\$(id -un)" = "$USER_NAME" ] && exec "$BASE/runtime/node/bin/node" server/src/cli.ts "\$@"
exec runuser -u "$USER_NAME" --preserve-environment -- "$BASE/runtime/node/bin/node" server/src/cli.ts "\$@"
EOF
chmod 755 "$BASE/bin/cabin"
ln -sfn "$NODE_DIR" "$BASE/runtime/node"

cat > "/etc/systemd/system/$SVC.service" <<EOF
[Unit]
Description=Mainline Cabin
After=network-online.target
Wants=network-online.target

[Service]
User=$USER_NAME
Group=$USER_NAME
WorkingDirectory=$BASE/current
EnvironmentFile=$CONF/env
ExecStart=$BASE/runtime/node/bin/node server/src/main.ts
Restart=always
RestartSec=3
UMask=0077
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=$DATA
PrivateTmp=true
PrivateDevices=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
RestrictNamespaces=true
LockPersonality=true
CapabilityBoundingSet=
MemoryMax=384M

[Install]
WantedBy=multi-user.target
EOF

cat > "/etc/systemd/system/$SVC-backup.service" <<EOF
[Unit]
Description=Mainline Cabin backup

[Service]
Type=oneshot
User=$USER_NAME
Group=$USER_NAME
WorkingDirectory=$BASE/current
EnvironmentFile=$CONF/env
UMask=0077
ExecStart=$BASE/runtime/node/bin/node server/src/cli.ts backup $DATA/backups --keep 30
EOF
cat > "/etc/systemd/system/$SVC-backup.timer" <<EOF
[Unit]
Description=Mainline Cabin daily backup

[Timer]
OnCalendar=*-*-* 04:20:00
RandomizedDelaySec=600
Persistent=true

[Install]
WantedBy=timers.target
EOF

healthy() {
  for _ in $(seq 1 20); do
    curl -fsS -m 2 "http://127.0.0.1:$PORT/api/health" 2>/dev/null | grep -q '"ok":true' && return 0
    sleep 1
  done
  return 1
}

ln -sfn "$REL" "$BASE/current"
systemctl daemon-reload
systemctl enable --quiet "$SVC" "$SVC-backup.timer"
systemctl restart "$SVC"
systemctl start "$SVC-backup.timer"
if ! healthy; then
  journalctl -u "$SVC" -n 20 --no-pager || true
  if [ -n "$PREV" ] && [ -d "$PREV" ]; then
    ln -sfn "$PREV" "$BASE/current"
    systemctl restart "$SVC"
    healthy && die '新版本没有正常启动，已退回上一个版本'
  fi
  die '服务没有正常启动，日志见上方'
fi
say "服务已启动：http://127.0.0.1:$PORT"

# ---------- HTTPS ----------
sed -e "s/__DOMAIN__/$DOMAIN/g" -e "s/__PORT__/$PORT/g" "$SRC/deploy/nginx.conf.example" > "$CONF/nginx.conf.example"
sed -e "s/__DOMAIN__/$DOMAIN/g" -e "s/__PORT__/$PORT/g" "$SRC/deploy/Caddyfile.example" > "$CONF/Caddyfile.example"
WEB="$(listener_name 443)"; WEB="${WEB:-$(listener_name 80)}"
if [ -z "$WEB" ] && [ "$CADDY" = 1 ]; then
  command -v apt-get >/dev/null || die '自动安装 Caddy 只支持 Debian / Ubuntu。其他系统请按 docs/部署.md 操作，应用本身已经装好'
  [ ! -s /etc/caddy/Caddyfile ] || die "已存在 /etc/caddy/Caddyfile，不会覆盖。请把 $CONF/Caddyfile.example 的内容加进去"
  say '安装 Caddy（自动申请和续期 HTTPS 证书）'
  apt-get update -qq
  apt-get install -y -qq caddy
  cp "$CONF/Caddyfile.example" /etc/caddy/Caddyfile
  systemctl enable --quiet caddy
  systemctl restart caddy
  say "已启用 HTTPS：https://$DOMAIN"
elif [ -n "$WEB" ]; then
  say "80/443 正由 $WEB 使用，没有改动它的配置。请手动加入以下文件之一的内容后重新载入："
  echo "  nginx：$CONF/nginx.conf.example"
  echo "  Caddy：$CONF/Caddyfile.example"
else
  say "还没有 HTTPS。80/443 目前空闲，可以加上 --install-caddy 重新运行，或参考 $CONF 下的样例自行配置"
fi

# 成员表有内容时会带「账号」表头
if ! "$BASE/bin/cabin" users 2>/dev/null | grep -q '账号'; then
  say '还没有成员账号。创建三个账号（初始密码只显示一次）：'
  echo "  sudo $BASE/bin/cabin init"
fi
