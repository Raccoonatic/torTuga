#!/bin/bash
# **************************************************************************** #
#                                                                              #
#                                                    ▒▓              ▓▒        #
#    01_check_and_tools.sh                          ▒▒ ▓▓▓        ▓▓▓ ▒▒       #
#                                                   ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒       #
#    By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█        #
#                                                    ███████░░░░███████        #
#    Created: 2026/12/08 11:31:25 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░       #
#    Updated: 2026/12/08 11:40:20 by Mapache            ▒ ░██  ██░ ▒           #
#                                                          ██████              #
#                                                                              #
# **************************************************************************** #

set -euo pipefail
source "$(dirname "$0")/lib_ui.sh"

echo -e "\n${MINT}        🐢 Checking operating system compatibility... 🐢\n${RSET}"
sleep 0.5

if ! command -v apt >/dev/null 2>&1; then
  echo -e "${BLOD}Error${B_WI}: ${BABY}This project requires the ${B_WI}'${ORNG}apt${B_WI}' ${BABY}package manager."
  echo -e "${BABY}It looks like you might not be running ${PURP}Ubuntu ${BABY}or ${PURP}Debian${B_WI}. ${NEOR}Aborting...${RSET}\n"
  exit 1
fi

OS_ID="$(grep -E '^ID=' /etc/os-release | cut -d '=' -f 2 | tr -d '"')"
if [ "$OS_ID" != "ubuntu" ] && [ "$OS_ID" != "debian" ]; then
  echo -e "${BLOD}Error${B_WI}: ${BABY}TorTuga is optimized for ${PURP}Ubuntu ${BABY}and ${PURP}Debian${B_WI} (detected: ${NEOR}${OS_ID}${B_WI}). ${NEOR}Aborting...${RSET}\n"
  exit 1
fi

banner "Tools & Dependencies Check"

REQUIRED_CMDS=(git curl jq openssl docker)
MISSING=()

for cmd in "${REQUIRED_CMDS[@]}"; do
  if command -v "$cmd" >/dev/null 2>&1; then
    echo -e "${BABY}✓${MINT} ${cmd} ${LIME}is already installed.${RSET}"
  else
    echo -e "${PINK}✗${MINT} ${cmd} ${BLOD}not found.${RSET}"
    MISSING+=("$cmd")
  fi
done

HAS_COMPOSE=0
if docker_cmd compose version >/dev/null 2>&1 || command -v docker-compose >/dev/null 2>&1; then
  echo -e "${BABY}✓${MINT} docker compose ${LIME}is already installed.${RSET}"
  HAS_COMPOSE=1
else
  echo -e "${PINK}✗${MINT} docker compose ${BLOD}not found.${RSET}"
fi

if [ ${#MISSING[@]} -eq 0 ] && [ "$HAS_COMPOSE" -eq 1 ]; then
  echo -e "\n${MINT}✓ All required system tools are ready. ${NEOR}Skipping installation...${RSET}"
  exit 0
fi

echo -e "\n${B_WI}Missing dependencies will be installed via ${ORNG}apt${B_WI}."
wait_enter "Hit Enter to install them (or Ctrl+C to cancel)..."

sudo apt update
for cmd in "${MISSING[@]}"; do
  case "$cmd" in
    docker) sudo apt install -y docker.io ;;
    *)      sudo apt install -y "$cmd" ;;
  esac
done

if [ "$HAS_COMPOSE" -eq 0 ]; then
  sudo apt install -y docker-compose-plugin || sudo apt install -y docker-compose
fi

sudo systemctl enable --now docker >/dev/null 2>&1 || true
echo -e "\n${LIME}✓ All tools installed successfully!${RSET}"
