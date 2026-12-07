#!/usr/bin/env bash
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
backend_dir=$(cd -- "$script_dir/.." && pwd)
repo_dir=$(cd -- "$backend_dir/.." && pwd)
target=${DEPLOY_TARGET:-root@39.102.208.5}
base=/opt/felidae-backend
release="$(date -u +%Y%m%dT%H%M%SZ)-$(git -C "$repo_dir" rev-parse --short HEAD)-$$"
build_dir=$(mktemp -d)
trap 'rm -rf -- "$build_dir"' EXIT

echo "构建 Linux amd64 后端：$release"
(
  cd "$backend_dir"
  CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -o "$build_dir/server" ./cmd/server
)

echo "上传到 $target:$base/releases/$release"
ssh -o BatchMode=yes "$target" "install -d -m 0755 '$base/releases/$release'"
scp -q -o BatchMode=yes "$build_dir/server" "$target:$base/releases/$release/server"
scp -q -o BatchMode=yes "$script_dir/run-server.sh" "$target:$base/run-server.sh"
scp -q -o BatchMode=yes "$script_dir/felidae-backend.service" "$target:/etc/systemd/system/felidae-backend.service"

ssh -o BatchMode=yes "$target" "bash -s -- '$release'" <<'REMOTE'
set -euo pipefail
release=$1
base=/opt/felidae-backend
release_dir="$base/releases/$release"

if ! id -u felidae-backend >/dev/null 2>&1; then
  useradd --system --user-group --no-create-home --shell /usr/sbin/nologin felidae-backend
fi
test -r /opt/neo4j/neo4j_auth.txt
chown root:root "$release_dir/server" "$base/run-server.sh" /etc/systemd/system/felidae-backend.service
chmod 0755 "$release_dir/server" "$base/run-server.sh"
chmod 0644 /etc/systemd/system/felidae-backend.service

previous=$(readlink "$base/current" || true)
ln -sfn "$release_dir" "$base/current.next"
mv -Tf "$base/current.next" "$base/current"
systemctl daemon-reload
systemctl enable felidae-backend.service >/dev/null
if systemctl restart felidae-backend.service; then
  for attempt in $(seq 1 15); do
    if curl -fsS --max-time 3 http://127.0.0.1:8080/api/ready 2>/dev/null | grep -q '"status":"ready"'; then
      echo "部署成功：$release"
      systemctl is-active felidae-backend.service
      exit 0
    fi
    sleep 2
  done
fi

echo "就绪检查失败，恢复上一个版本" >&2
if [ -n "$previous" ]; then
  ln -sfn "$previous" "$base/current.next"
  mv -Tf "$base/current.next" "$base/current"
  systemctl restart felidae-backend.service || true
else
  systemctl stop felidae-backend.service || true
fi
exit 1
REMOTE
