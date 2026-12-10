#!/bin/bash
# **************************************************************************** #
#                                                                              #
#                                                    ▒▓              ▓▒        #
#    99_reset.sh                                    ▒▒ ▓▓▓        ▓▓▓ ▒▒       #
#                                                   ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒       #
#    By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█        #
#                                                    ███████░░░░███████        #
#    Created: 2026/12/08 11:33:09 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░       #
#    Updated: 2026/12/08 23:45:06 by Mapache            ▒ ░██  ██░ ▒           #
#                                                          ██████              #
#                                                                              #
# **************************************************************************** #

set -euo pipefail
source "$(dirname "$0")/lib_ui.sh"

echo -e "\n${ORNG}⚠ WARNING: This will destroy local containers, Docker volumes, .env, and .state/ markers."
echo -e "${NEOR}(Your remote Supabase cloud database is kept safe and NOT wiped.)${RSET}\n"
wait_enter "Press Enter to confirm reset (or Ctrl+C to abort)..."

echo -n -e "${ORNG}⚠ Resetting ${B_WI}'${LIME}A TorTuga Demente${B_WI}'${ORNG} local environment.${RSET}"
sleep 0.5; echo -n -e "${B_WI} In 3,"
sleep 0.8; echo -n -e " 2, "
sleep 0.8; echo -n -e "1. "
sleep 0.4; echo -n -e "${BLOD}Boom"
sleep 0.25; echo -n -e "${B_WI}."
sleep 0.25; echo -n -e "."
sleep 0.25; echo -e ".${RSET}\n"

compose_cmd down -v --remove-orphans >/dev/null 2>&1 || true
while IFS= read -r vol; do
  [ -n "$vol" ] && docker_cmd volume rm "$vol" >/dev/null 2>&1 || true
done < <(docker_cmd volume ls -q | grep -E '_n8n_data$' || true)
rm -rf .env .state/

echo -e "${LIME}✓ Clean slate restored! Run ${ORNG}make${LIME} to start fresh.${RSET}\n"
