#!/bin/bash
# **************************************************************************** #
#                                                                              #
#                                                    ▒▓              ▓▒        #
#    04_stack_control.sh                            ▒▒ ▓▓▓        ▓▓▓ ▒▒       #
#                                                   ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒       #
#    By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█        #
#                                                    ███████░░░░███████        #
#    Created: 2026/12/08 11:32:48 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░       #
#    Updated: 2026/12/08 11:51:19 by Mapache            ▒ ░██  ██░ ▒           #
#                                                          ██████              #
#                                                                              #
# **************************************************************************** #

set -euo pipefail
source "$(dirname "$0")/lib_ui.sh"

ACTION="${1:-status}"

case "$ACTION" in
  up)
    banner "TorTuga n8n Stack"
    if docker_cmd ps --format '{{.Names}}' | grep -q '^tortuga-n8n$'; then
      echo -e "${MINT}✓ Container ${B_WI}'${LIME}tortuga-n8n${B_WI}' ${MINT}is already running. ${NEOR}Skipping...${RSET}"
    else
      echo -e "${BABY}➔ Starting Docker services...${RSET}"
      compose_cmd up -d
      sleep 2
    fi
    LAN_IP="$(hostname -I | awk '{print $1}')"
    echo -e "\n${MINT}● Local URL:${B_WI}   http://localhost:5678${RSET}"
    echo -e "${BABY}● Windows URL:${B_WI} http://${LAN_IP}:5678${RSET}\n"
    ;;
  down)
    echo -e "\n${BABY}Stopping TorTuga Docker stack...${RSET}"
    compose_cmd down || true
    echo -e "${LIME}✓ Stack stopped.${RSET}\n"
    ;;
  status)
    echo ""
    if docker_cmd ps --format '{{.Names}}' | grep -q '^tortuga-n8n$'; then
      echo -e "${MINT}● ${NEOR}Container ${B_WI}'${LIME}tortuga-n8n${B_WI}' ${NEOR}is ${MINT}RUNNING${RSET}"
    elif docker_cmd ps -a --format '{{.Names}}' | grep -q '^tortuga-n8n$'; then
      echo -e "${PINK}■ ${NEOR}Container ${B_WI}'${LIME}tortuga-n8n${B_WI}' ${NEOR}is ${PINK}STOPPED.${RSET}"
    else
      echo -e "${BLOD}✗ ${NEOR}Container ${B_WI}'${LIME}tortuga-n8n${B_WI}' ${ORNG}DOES NOT EXIST (${BLOD}Dead ${ORNG}/ ${BLOD}Deleted${ORNG})${B_WI}.${RSET}"
    fi
    echo ""
    ;;
esac
