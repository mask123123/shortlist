#!/bin/sh
# Run a new deployment with synthetic credentials. Never connect to the beta workspace.
set -eu
cd "$(dirname "$0")/.."
umask 077
mkdir -p .runtime
scratch=$(mktemp -d .runtime/verify-XXXXXXXX)
name="shortlist-check-$(openssl rand -hex 6)"
export SHORTLIST_API_IMAGE="$name-api:local"
export SHORTLIST_PORT="$(node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{process.stdout.write(String(s.address().port)); s.close()})')"
export TEST_URL="http://127.0.0.1:$SHORTLIST_PORT"
export INVITE_CODE="$(openssl rand -hex 16)"
export INVITE_SIGNING_KEY="$(openssl rand -hex 32)"
export ALLOW_SHARED_INVITE=true
export NEXT_TELEMETRY_DISABLED=1
export POSTGRES_PASSWORD="$(openssl rand -hex 20)"
compose_test() { docker compose --env-file /dev/null -f docker-compose.yml -p "$name" "$@"; }
dispose_test() {
  compose_test down --volumes --remove-orphans
  docker image rm "$SHORTLIST_API_IMAGE" "$name-web" >/dev/null 2>&1 || :
}
trap dispose_test EXIT
trap 'exit 1' HUP INT TERM
# Exclude the public network monitor. Test its daily initialization separately with fixtures.
compose_test up -d --wait --build web scheduler >"$scratch/compose.log" 2>&1 || {
  echo "构建错误，检查 $scratch/compose.log" >&2
  exit 1
}
compose_test exec -T api python -m scheduler --once
unset POSTGRES_PASSWORD INVITE_SIGNING_KEY
# Compose still interpolates values when stopping the temporary project.
export POSTGRES_PASSWORD=unused-on-teardown
(cd web && npm run typecheck && npm run test:e2e)
(cd mobile && npm run test:live)
