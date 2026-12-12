#!/bin/bash
# **************************************************************************** #
#                                                                              #
#                                                    ▒▓              ▓▒        #
#    lib_ui.sh                                      ▒▒ ▓▓▓        ▓▓▓ ▒▒       #
#                                                   ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒       #
#    By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█        #
#                                                    ███████░░░░███████        #
#    Created: 2026/12/08 11:31:29 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░       #
#    Updated: 2026/12/12 19:37:08 by Mapache            ▒ ░██  ██░ ▒           #
#                                                          ██████              #
#                                                                              #
# **************************************************************************** #

set -euo pipefail

# Exact NewsDen-inspired neon ANSI theme
NEOR='\033[3m\033[38;2;255;153;51m'
MINT='\033[1;38;2;0;255;140m'      # TorTuga #00FF8C
ORNG='\033[1;38;2;255;136;0m'      # Nacionais #FF8800
PURP='\033[1;38;2;196;51;255m'     # Gente #C433FF
PINK='\033[1;38;2;255;0;76m'       # Política #FF004C
BABY='\033[1;38;2;0;229;255m'      # Internacionais #00E5FF
YELL='\033[1;38;2;255;230;0m'      # Espetáculo #FFE600
BLOD='\033[1;38;2;255;0;0m'
LIME='\033[1;38;2;0;255;0m'
B_WI='\033[1;37m'
RSET='\033[0m'

# Aliases for v2 scripts
CYAN="$BABY"
YELLOW="$YELL"
RED="$BLOD"

ENV_FILE=".env"

banner() {
  local title="$1"
  echo -e "\n                 ${PURP}..*${LIME}#${PINK}>${BABY}--${LIME}>${BABY}>${MINT}===========${BABY}<${LIME}<${BABY}--${PINK}<${LIME}#${PURP}*..${RSET}\n"
  echo -e "                 🐢   ${MINT}${title}${RSET}   🐢\n"
  echo -e "                 ${PURP}..*${LIME}#${PINK}>${BABY}--${LIME}>${BABY}>${MINT}===========${BABY}<${LIME}<${BABY}--${PINK}<${LIME}#${PURP}*..${RSET}\n"
}

divider() {
  echo -e "\n                       ${PINK}-${PURP}_${PINK}-${PURP}_${PINK}-${PURP}_${PINK}-${PURP}_${PINK}-${PURP}_${PINK}-${PURP}_${PINK}-${PURP}_${PINK}-${PURP}_${PINK}-${RSET}\n"
}

wait_enter() {
  local msg="${1:-Press Enter to continue...}"
  echo -e -n "${B_WI}${msg}${RSET} "
  read -r _
  echo ""
}

# Run docker with sudo only if current user lacks socket access
docker_cmd() {
  if docker info >/dev/null 2>&1; then
    docker "$@"
  else
    sudo docker "$@"
  fi
}

compose_cmd() {
  if docker_cmd compose version >/dev/null 2>&1; then
    docker_cmd compose "$@"
  elif command -v docker-compose >/dev/null 2>&1; then
    sudo docker-compose "$@"
  else
    echo -e "${BLOD}Error${B_WI}: Docker Compose not found.${RSET}" >&2
    exit 1
  fi
}

ensure_env_file() {
  if [ ! -f "$ENV_FILE" ]; then
    touch "$ENV_FILE"
    chmod 600 "$ENV_FILE"
  fi
}

get_env() {
  local key="$1"
  [ -f "$ENV_FILE" ] || return 0
  grep -E "^${key}=" "$ENV_FILE" | head -n 1 | cut -d'=' -f2- || true
}

env_is_set() {
  local val
  val="$(get_env "$1")"
  [ -n "$val" ]
}

upsert_env() {
  local key="$1"
  local value="$2"
  ensure_env_file
  local tmp_file
  tmp_file="$(mktemp)"
  grep -v -E "^${key}=" "$ENV_FILE" > "$tmp_file" || true
  printf '%s=%s\n' "$key" "$value" >> "$tmp_file"
  mv "$tmp_file" "$ENV_FILE"
  chmod 600 "$ENV_FILE"
}

# Plain input prompt (re-prompts if empty)
prompt_value() {
  local label="$1"
  local result=""
  while [ -z "$result" ]; do
    echo -e -n "${MINT}${label}${B_WI}\n> ${RSET}" >&2
    IFS= read -r result
    result="$(printf '%s' "$result" | xargs)"
    if [ -z "$result" ]; then
      echo -e "${BLOD}Error${B_WI}: ${NEOR}Value cannot be empty. Please try again.${RSET}" >&2
    fi
  done
  printf '%s' "$result"
}

# Masked secret prompt with * feedback (inspired by your NewsDen password loop)
prompt_secret() {
  local label="$1"
  local secret=""
  while [ -z "$secret" ]; do
    echo -e -n "${MINT}${label}${B_WI}\n> ${RSET}" >&2
    secret=""
    while IFS= read -rsn1 char; do
      if [[ $char == $'\0' || -z $char ]]; then break; fi
      if [[ $char == $'\177' || $char == $'\b' ]]; then
        if [ ${#secret} -gt 0 ]; then
          secret="${secret%?}"
          echo -en "\b \b" >&2
        fi
      else
        secret+="$char"
        echo -n "*" >&2
      fi
    done
    echo "" >&2
    if [ -z "$secret" ]; then
      echo -e "${BLOD}Error${B_WI}: ${NEOR}Secret cannot be empty. Please try again.${RSET}" >&2
    fi
  done
  printf '%s' "$secret"
}
