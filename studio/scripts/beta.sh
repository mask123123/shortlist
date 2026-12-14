#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
umask 077

action=${1:-up}
if [ "$action" = up ]; then
  mkdir -p .runtime
  if [ ! -f .runtime/env ]; then
    printf 'INVITE_CODE=%s\nPOSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 6)" "$(openssl rand -hex 24)" > .runtime/env
  fi
  if ! grep -q '^INVITE_SIGNING_KEY=' .runtime/env; then
    printf '\nINVITE_SIGNING_KEY=%s\n' "$(openssl rand -hex 32)" >> .runtime/env
  fi
elif [ ! -f .runtime/env ]; then
  echo "尚未配置本机服务。请先运行 scripts/beta.sh up。" >&2
  exit 1
fi

dc() { docker compose --env-file .runtime/env "$@"; }

shared_enabled() {
  # Match Compose's environment override and its default for empty values.
  # Read only the switch, never execute the env file.
  mode=${ALLOW_SHARED_INVITE-$(awk '
    /^[[:space:]]*(export[[:space:]]+)?ALLOW_SHARED_INVITE[[:space:]]*=/ {
      sub(/^[^=]*=[[:space:]]*/, "")
      sub(/[[:space:]]+#.*/, "")
      sub(/[[:space:]]+$/, "")
      value=$0
    }
    END { print value }
  ' .runtime/env)}
  case "$mode" in
    \"*\") mode=${mode#\"}; mode=${mode%\"} ;;
    \'*\') mode=${mode#\'}; mode=${mode%\'} ;;
  esac
  case "$mode" in ''|1|[Tt][Rr][Uu][Ee]) return 0 ;; *) return 1 ;; esac
}

private_help='共享邀请已关闭。请部署者运行 scripts/beta.sh issue 24，按提示输入受邀邮箱签发专属码。'
case "$action" in
  up)
    dc up -d --build --wait
    echo "http://127.0.0.1:${SHORTLIST_PORT:-18379}"
    if shared_enabled; then echo "邀请码可用 scripts/beta.sh invite 在本机查看"; else echo "$private_help"; fi
    ;;
  invite)
    if ! shared_enabled; then echo "$private_help" >&2; exit 1; fi
    sed -n 's/^INVITE_CODE=//p' .runtime/env
    ;;
  issue) dc exec api python -m accounts --hours "${2:-24}" ;;
  down) dc down ;;
  status) dc ps ;;
  logs) dc logs -f --tail=80 ;;
  *) echo "Usage: $0 [up|down|invite|issue|status|logs]" >&2; exit 2;;
esac
