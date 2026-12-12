#!/bin/bash
# **************************************************************************** #
#                                                                              #
#                                                    ▒▓              ▓▒        #
#    04_stack_control.sh                            ▒▒ ▓▓▓        ▓▓▓ ▒▒       #
#                                                   ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒       #
#    By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█        #
#                                                    ███████░░░░███████        #
#    Created: 2026/12/08 11:32:48 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░       #
#    Updated: 2026/12/12 18:39:21 by Mapache            ▒ ░██  ██░ ▒           #
#                                                          ██████              #
#                                                                              #
# **************************************************************************** #

set -euo pipefail
source "$(dirname "$0")/lib_ui.sh"

ACTION="${1:-status}"
mkdir -p .state

compose_cmd() {
  if docker compose version >/dev/null 2>&1; then
    docker compose "$@"
  else
    docker-compose "$@"
  fi
}

check_container() {
  local name="$1"
  local state
  state=$(docker inspect -f '{{.State.Status}}' "$name" 2>/dev/null || echo "stopped")
  if [[ "$state" == "running" ]]; then
    echo -e "  ${LIME}● ${name}${RSET} (running)"
  else
    echo -e "  ${RED}✕ ${name}${RSET} (${state})"
  fi
}

case "$ACTION" in
  up)
    NEW_HASH=$(sha256sum .env 2>/dev/null | awk '{print $1}' || echo "none")
    OLD_HASH=$(cat .state/env.sha256 2>/dev/null || echo "")

    NEED_UP=false
    for c in tortuga-n8n tortuga-satori tortuga-newsroom; do
      if [[ "$(docker inspect -f '{{.State.Status}}' "$c" 2>/dev/null || echo "")" != "running" ]]; then
        NEED_UP=true
      fi
    done

    if [[ "$NEW_HASH" != "$OLD_HASH" || "$NEED_UP" == "true" ]]; then
      echo -e "${CYAN}Starting & building TorTuga v2 stack (n8n + satori + newsroom)...${RSET}"
      compose_cmd up -d --build
      echo "$NEW_HASH" > .state/env.sha256
    else
      echo -e "${LIME}✓ All 3 containers already running with latest .env${RSET}"
    fi
    ;;

  restart)
    echo -e "${CYAN}Rebuilding & restarting TorTuga v2 stack...${RSET}"
    compose_cmd up -d --build --force-recreate
    sha256sum .env 2>/dev/null | awk '{print $1}' > .state/env.sha256 || true
    ;;

  down)
    echo -e "${YELLOW}Stopping TorTuga v2 containers...${RSET}"
    compose_cmd down
    ;;

  panic)
    echo -e "${RED}🛑 PANIC TRIGGERED — Pausing remote Supabase pipeline & stopping all containers...${RSET}"
    if [[ -f .env ]]; then
      set -a && source .env && set +a
      if [[ -n "${SUPABASE_URL:-}" && -n "${SUPABASE_SERVICE_ROLE_KEY:-}" ]]; then
        curl -sS -X PATCH "${SUPABASE_URL%/}/rest/v1/system_state?id=eq.1" \
          -H "apikey: ${SUPABASE_SERVICE_ROLE_KEY}" \
          -H "Authorization: Bearer ${SUPABASE_SERVICE_ROLE_KEY}" \
          -H "Content-Type: application/json" \
          -d '{"is_paused":true,"paused_reason":"Emergency make panic"}' >/dev/null || true
      fi
    fi
    compose_cmd down --remove-orphans
    echo -e "${RED}✓ Remote Kill-Switch ON and local/VPS containers halted.${RSET}"
    ;;

  status|*)
    echo -e "\n${MINT}━━━ TorTuga v2 Stack Status ━━━${RSET}"
    check_container tortuga-n8n
    check_container tortuga-satori
    check_container tortuga-newsroom
    echo ""
    docker stats --no-stream --format "  {{.Name}}: CPU {{.CPUPerc}} | RAM {{.MemUsage}}" \
      tortuga-n8n tortuga-satori tortuga-newsroom 2>/dev/null || true
    echo ""
    echo -n "  satori /health:   " && (curl -s --max-time 3 http://127.0.0.1:3001/health || echo "unreachable") && echo ""
    PORT="${NEWSROOM_PORT:-8080}"
    echo -n "  newsroom /health: " && (curl -s --max-time 3 "http://127.0.0.1:${PORT}/health" || echo "unreachable") && echo ""
    ;;
esac
