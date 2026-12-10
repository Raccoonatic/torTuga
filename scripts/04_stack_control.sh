#!/bin/bash
# **************************************************************************** #
#                                                                              #
#                                                    ▒▓              ▓▒        #
#    04_stack_control.sh                            ▒▒ ▓▓▓        ▓▓▓ ▒▒       #
#                                                   ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒       #
#    By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█        #
#                                                    ███████░░░░███████        #
#    Created: 2026/12/08 11:32:48 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░       #
#    Updated: 2026/12/09 15:25:51 by Mapache            ▒ ░██  ██░ ▒           #
#                                                          ██████              #
#                                                                              #
# **************************************************************************** #

set -euo pipefail
source "$(dirname "$0")/lib_ui.sh"

ACTION="${1:-status}"

case "$ACTION" in
  up)
    banner "TorTuga Docker Stack"
    mkdir -p .state
    ENV_HASH_FILE=".state/env.sha256"
    CUR_ENV_HASH="$( [ -f ".env" ] && sha256sum .env | awk '{print $1}' || echo "none" )"
    ENV_CHANGED=0
    if [ ! -f "$ENV_HASH_FILE" ] || [ "$(cat "$ENV_HASH_FILE")" != "$CUR_ENV_HASH" ]; then
      ENV_CHANGED=1
    fi

    if docker_cmd ps --format '{{.Names}}' | grep -q '^tortuga-n8n$' \
       && docker_cmd ps --format '{{.Names}}' | grep -q '^tortuga-satori$' \
       && [ "$ENV_CHANGED" -eq 0 ]; then
      echo -e "${MINT}✓ Containers ${B_WI}'${LIME}tortuga-n8n${B_WI}'${MINT} & ${B_WI}'${LIME}tortuga-satori${B_WI}' ${MINT}are running & .env is unchanged. ${NEOR}Skipping...${RSET}"
    else
      if [ "$ENV_CHANGED" -eq 1 ]; then
        echo -e "${BABY}➔ Detected .env update — syncing Docker services (n8n + satori)...${RSET}"
      else
        echo -e "${BABY}➔ Starting & syncing Docker services (n8n + satori)...${RSET}"
      fi
      compose_cmd up -d --build
      printf '%s' "$CUR_ENV_HASH" > "$ENV_HASH_FILE"
      sleep 2
    fi
    LAN_IP="$(hostname -I | awk '{print $1}')"
    echo -e "\n${MINT}● n8n Local:${B_WI}    http://localhost:5678${RSET}"
    echo -e "${BABY}● n8n Windows:${B_WI}  http://${LAN_IP}:5678${RSET}"
    echo -e "${YELL}● Satori API:${B_WI}   http://localhost:3001/health${RSET}\n"
    ;;
  down)
    echo -e "\n${BABY}Stopping TorTuga Docker stack...${RSET}"
    compose_cmd down || true
    echo -e "${LIME}✓ Stack stopped.${RSET}\n"
    ;;
  panic)
    echo -e "\n${BLOD}🛑 EMERGENCY PANIC STOP!${RSET}"
    if env_is_set "SUPABASE_URL" && env_is_set "SUPABASE_SERVICE_ROLE_KEY"; then
      SB_URL="$(get_env "SUPABASE_URL")"
      SB_KEY="$(get_env "SUPABASE_SERVICE_ROLE_KEY")"
      curl -fsS -X PATCH "${SB_URL%/}/rest/v1/system_state?id=eq.1" \
        -H "apikey: ${SB_KEY}" \
        -H "Authorization: Bearer ${SB_KEY}" \
        -H "Content-Type: application/json" \
        -d '{"is_paused":true,"paused_reason":"Emergency make panic via terminal"}' >/dev/null 2>&1 || true
      echo -e "${ORNG}✓ Remote Supabase kill-switch set to PAUSED.${RSET}"
    fi
    compose_cmd kill >/dev/null 2>&1 || true
    compose_cmd down --remove-orphans >/dev/null 2>&1 || true
    echo -e "${LIME}✓ All local containers killed immediately.${RSET}\n"
    ;;
  status)
    echo ""
    SERVICES=(tortuga-n8n tortuga-satori)
    if docker_cmd ps -a --format '{{.Names}}' | grep -q '^tortuga-tunnel$'; then
      SERVICES+=(tortuga-tunnel)
    fi
    for svc in "${SERVICES[@]}"; do
      if docker_cmd ps --format '{{.Names}}' | grep -q "^${svc}$"; then
        echo -e "${MINT}● ${NEOR}Container ${B_WI}'${LIME}${svc}${B_WI}' ${NEOR}is ${MINT}RUNNING${RSET}"
      elif docker_cmd ps -a --format '{{.Names}}' | grep -q "^${svc}$"; then
        echo -e "${PINK}■ ${NEOR}Container ${B_WI}'${LIME}${svc}${B_WI}' ${NEOR}is ${PINK}STOPPED.${RSET}"
      else
        echo -e "${BLOD}✗ ${NEOR}Container ${B_WI}'${LIME}${svc}${B_WI}' ${ORNG}DOES NOT EXIST (${BLOD}Dead ${ORNG}/ ${BLOD}Deleted${ORNG})${B_WI}.${RSET}"
      fi
    done
    echo ""
    ;;
esac
