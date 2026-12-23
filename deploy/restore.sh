#!/usr/bin/env bash
# 恢复备份：sudo bash deploy/restore.sh /var/lib/mainline-cabin/backups/cabin-YYYYMMDD-HHMMSS.db
# 会先验证备份，再停止服务，并把当前数据库另存一份；启动失败时会提示如何退回。
set -euo pipefail
BASE=/opt/mainline-cabin
FILE="$(readlink -f "${1:?请指定备份文件}")"
[ "$(id -u)" = 0 ] || { echo '需要 root 权限'; exit 1; }
# 服务账号只能读取自己的目录，外部拿来的备份先放进去
IN=/var/lib/mainline-cabin/backups/restore-input.db
install -m 600 -o cabin -g cabin "$FILE" "$IN"
"$BASE/bin/cabin" verify "$IN"
read -r -p '将用这份备份替换当前数据，所有设备需要重新登录。输入 yes 继续：' ok
[ "$ok" = yes ] || { echo '已取消'; exit 1; }
systemctl stop mainline-cabin
trap 'systemctl start mainline-cabin' EXIT
"$BASE/bin/cabin" restore "$IN" --yes
