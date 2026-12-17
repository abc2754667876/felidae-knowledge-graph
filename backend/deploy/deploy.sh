#!/usr/bin/env bash
set -euo pipefail
umask 077

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
backend_dir=$(cd -- "$script_dir/.." && pwd)
repo_dir=$(cd -- "$backend_dir/.." && pwd)
source "$repo_dir/deploy/config.sh"
load_deploy_config "$repo_dir/.env.deploy" backend
base=/opt/felidae-backend
release="$(date -u +%Y%m%dT%H%M%SZ)-$(git -C "$repo_dir" rev-parse --short HEAD)-$$"
build_dir=$(mktemp -d)
trap 'rm -rf -- "$build_dir"' EXIT

# Validate locally before uploading anything. The file is data, never shell code.
python3 "$script_dir/prepare-env.py" "$backend_dir/.env" "$build_dir/.env"
echo "构建 Linux amd64 后端：$release"
(
  cd "$backend_dir"
  CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -o "$build_dir/server" ./cmd/server
)

# 只替换部署域名，保留 Nginx 的 $host、$request_uri 等变量。
sed "s/__API_DOMAIN__/$DEPLOY_API_DOMAIN/g" \
  "$script_dir/nginx-felidae-api.conf" > "$build_dir/nginx-felidae-api.conf"
sed -e "s/__WEB_DOMAINS__/$DEPLOY_WEB_DOMAIN${DEPLOY_WEB_ALIAS:+ $DEPLOY_WEB_ALIAS}/g" \
    -e "s/__WEB_DOMAIN__/$DEPLOY_WEB_DOMAIN/g" \
  "$repo_dir/fronted/deploy/nginx-felidae.conf" > "$build_dir/nginx-felidae.conf"

echo "上传程序、私有环境配置和 Nginx 配置"
ssh -o BatchMode=yes -o ConnectTimeout=10 "$DEPLOY_TARGET" "install -d -m 0700 '$base/releases/$release'"
scp -q -o BatchMode=yes "$build_dir/server" "$build_dir/.env" \
  "$script_dir/run-server.sh" "$script_dir/felidae-backend.service" \
  "$script_dir/test-agent.py" "$build_dir/nginx-felidae-api.conf" \
  "$build_dir/nginx-felidae.conf" "$DEPLOY_TARGET:$base/releases/$release/"

ssh -o BatchMode=yes -o ConnectTimeout=10 "$DEPLOY_TARGET" \
  "bash -s -- '$release' '$DEPLOY_API_DOMAIN' '$DEPLOY_WEB_DOMAIN' '$DEPLOY_WEB_ALIAS'" <<'REMOTE'
set -euo pipefail
umask 077
release=$1
api_domain=$2
web_domain=$3
web_alias=$4
base=/opt/felidae-backend
release_dir="$base/releases/$release"
unit=/etc/systemd/system/felidae-backend.service
api_conf=/etc/nginx/sites-available/$api_domain
web_conf=/etc/nginx/sites-available/$web_domain

exec 9>"$base/.deploy.lock"
flock -w 30 9
for tool in python3 nginx curl systemctl; do command -v "$tool" >/dev/null; done
test -r /opt/neo4j/neo4j_auth.txt
test -f "$unit"
test -f "$api_conf"
test -f "$web_conf"
test -L /etc/nginx/sites-enabled/$api_domain
test -L /etc/nginx/sites-enabled/$web_domain
if ! id -u felidae-backend >/dev/null 2>&1; then
  useradd --system --user-group --no-create-home --shell /usr/sbin/nologin felidae-backend
fi
chown -R root:root "$release_dir"
chmod 0755 "$release_dir" "$release_dir/server" "$release_dir/run-server.sh"
chmod 0600 "$release_dir/.env"
chmod 0644 "$release_dir/felidae-backend.service" "$release_dir/test-agent.py"
previous=$(readlink "$base/current" || true)
cp -p "$unit" "$release_dir/previous.service"
cp -p "$api_conf" "$release_dir/previous-api.conf"
cp -p "$web_conf" "$release_dir/previous-web.conf"

activate() {
  ln -sfn "$1" "$base/current.next"
  mv -Tf "$base/current.next" "$base/current"
}
rollback() {
  status=$?
  trap - EXIT
  echo "发布验收失败，恢复程序、环境配置、systemd 和 Nginx" >&2
  cp -p "$release_dir/previous.service" "$unit"
  cp -p "$release_dir/previous-api.conf" "$api_conf"
  cp -p "$release_dir/previous-web.conf" "$web_conf"
  if [ -n "$previous" ]; then
    activate "$previous"
    systemctl daemon-reload
    systemctl restart felidae-backend.service || true
  else
    systemctl stop felidae-backend.service || true
    rm -f "$base/current"
  fi
  nginx -t && systemctl reload nginx || true
  exit "$status"
}
trap rollback EXIT

install -m 0644 "$release_dir/felidae-backend.service" "$unit"
install -m 0644 "$release_dir/nginx-felidae-api.conf" "$api_conf"
install -m 0644 "$release_dir/nginx-felidae.conf" "$web_conf"
nginx -t
activate "$release_dir"
systemctl daemon-reload
systemctl enable felidae-backend.service >/dev/null
systemctl restart felidae-backend.service
ready=false
for attempt in $(seq 1 15); do
  if curl -fsS --max-time 3 http://127.0.0.1:8080/api/ready 2>/dev/null | grep -q '"status":"ready"'; then
    ready=true
    break
  fi
  sleep 2
done
test "$ready" = true
python3 "$release_dir/test-agent.py" http://127.0.0.1:8080 --status-only
systemctl reload nginx
for domain in "$api_domain" "$web_domain" "$web_alias"; do
  [[ -n "$domain" ]] || continue
  curl --noproxy '*' --resolve "$domain:443:127.0.0.1" -fsS --max-time 10 \
    "https://$domain/api/v1/taxonomy" | grep -q '"taxonomyVersion"'
  python3 "$release_dir/test-agent.py" "https://$domain" --status-only
done
# This makes real model calls and consumes the configured daily budget.
python3 "$release_dir/test-agent.py" "https://$web_domain"
trap - EXIT
echo "部署及 Agent 真实链路验收成功：$release"
systemctl is-active felidae-backend.service
REMOTE
