# 由前后端部署脚本加载。只解析白名单字段，不执行 .env.deploy 中的命令。
load_deploy_config() {
  local file=$1 component=$2 line key value seen=" "
  local LC_ALL=C
  if [[ -f "$file" ]]; then
    while IFS= read -r line || [[ -n "$line" ]]; do
      line=${line%$'\r'}
      case "$line" in
        ''|'#'*) continue ;;
        DEPLOY_TARGET=*|DEPLOY_WEB_DOMAIN=*|DEPLOY_WEB_ALIAS=*|DEPLOY_API_DOMAIN=*)
          key=${line%%=*}
          value=${line#*=}
          if [[ "$seen" == *" $key "* ]]; then
            echo ".env.deploy 中重复设置了 $key" >&2
            return 1
          fi
          seen+="$key "
          # 显式设置的环境变量优先，包括空值。
          if [[ -z ${!key+x} ]]; then
            printf -v "$key" '%s' "$value"
          fi ;;
        *) echo ".env.deploy 存在未知字段或格式错误" >&2; return 1 ;;
      esac
    done < "$file" || return 1
  fi

  if [[ ! ${DEPLOY_TARGET:-} =~ ^([a-zA-Z0-9_][a-zA-Z0-9_.-]*@)?[a-zA-Z0-9_][a-zA-Z0-9_.-]*$ ]]; then
    echo "请在 .env.deploy 或环境变量中设置 DEPLOY_TARGET（SSH 别名或 user@host）" >&2
    return 1
  fi
  DEPLOY_WEB_ALIAS=${DEPLOY_WEB_ALIAS:-}
  local domains=(DEPLOY_WEB_DOMAIN)
  if [[ -n "$DEPLOY_WEB_ALIAS" ]]; then domains+=(DEPLOY_WEB_ALIAS); fi
  if [[ "$component" == backend ]]; then domains+=(DEPLOY_API_DOMAIN); fi
  local label='[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?'
  for key in "${domains[@]}"; do
    value=${!key:-}
    if [[ ! "$value" =~ ^$label(\.$label)+$ || ${#value} -gt 253 ]]; then
      echo "请在 .env.deploy 或环境变量中设置有效的 $key（仅域名）" >&2
      return 1
    fi
  done
  if [[ "$component" == backend && ( "$DEPLOY_API_DOMAIN" == "$DEPLOY_WEB_DOMAIN" || "$DEPLOY_API_DOMAIN" == "$DEPLOY_WEB_ALIAS" ) ]]; then
    echo "API 和前端必须使用不同的域名" >&2
    return 1
  fi
}
