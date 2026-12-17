#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
source ../deploy/config.sh
load_deploy_config ../.env.deploy fronted
base=/var/www/felidae
release="$(date -u +%Y%m%dT%H%M%SZ)-$(git rev-parse --short HEAD)-$$"
remote=(ssh -o BatchMode=yes -o ConnectTimeout=10 "$DEPLOY_TARGET")

echo "构建前端 $release"
npm run build
test -s dist/index.html
test -d dist/assets

echo "上传前端静态文件"
"${remote[@]}" "install -d -m 0755 '$base/releases' && mkdir '$base/releases/$release'"
rsync -rz --exclude='.*' -e 'ssh -o BatchMode=yes -o ConnectTimeout=10' \
  dist/ "$DEPLOY_TARGET:$base/releases/$release/"

"${remote[@]}" "bash -s -- '$base' '$release' '$DEPLOY_WEB_DOMAIN' '$DEPLOY_WEB_ALIAS'" <<'REMOTE'
set -euo pipefail
cd "$1"
release="releases/$2"
exec 9>.deploy.lock
flock -w 30 9
test -s "$release/index.html"
chmod -R u=rwX,go=rX "$release"
previous=$(readlink current || true)

activate() {
  ln -sfn "$1" current.next
  mv -Tf current.next current
}

rollback() {
  echo "发布检查失败，撤销本次切换" >&2
  if [[ -n "$previous" ]]; then
    activate "$previous"
  else
    unlink current
  fi
}

activate "$release"
trap rollback EXIT
for domain in "$3" "$4"; do
  [[ -n "$domain" ]] || continue
  echo "检查 https://$domain"
  check=(curl --noproxy '*' --resolve "$domain:443:127.0.0.1" -fsS --max-time 15)
  "${check[@]}" "https://$domain/" | cmp - "$release/index.html"
  "${check[@]}" "https://$domain/api/ready" | grep -F '"status":"ready"'
  "${check[@]}" "https://$domain/api/v1/taxonomy" | grep -F '"taxonomyVersion"' >/dev/null
done
trap - EXIT
echo "前端发布成功 $release，上一版本 ${previous:-无}"
REMOTE
