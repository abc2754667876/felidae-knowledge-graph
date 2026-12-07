#!/usr/bin/env bash
set -euo pipefail

auth_file="${CREDENTIALS_DIRECTORY:?systemd credential directory is missing}/neo4j_auth"
auth=$(cat -- "$auth_file")
case "$auth" in
  */*) ;;
  *) echo "Invalid Neo4j credential format" >&2; exit 1 ;;
esac
export NEO4J_USERNAME="${auth%%/*}"
export NEO4J_PASSWORD="${auth#*/}"
unset auth
exec /opt/felidae-backend/current/server
