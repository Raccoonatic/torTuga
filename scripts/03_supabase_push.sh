#!/bin/bash
# **************************************************************************** #
#                                                                              #
#                                                    ▒▓              ▓▒        #
#    03_supabase_push.sh                            ▒▒ ▓▓▓        ▓▓▓ ▒▒       #
#                                                   ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒       #
#    By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█        #
#                                                    ███████░░░░███████        #
#    Created: 2026/12/08 11:32:12 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░       #
#    Updated: 2026/12/08 23:55:44 by Mapache            ▒ ░██  ██░ ▒           #
#                                                          ██████              #
#                                                                              #
# **************************************************************************** #

set -euo pipefail
source "$(dirname "$0")/lib_ui.sh"

banner "Supabase Schema Bootstrap"

if ! env_is_set "SUPABASE_DB_URL"; then
  echo -e "${BLOD}Error${B_WI}: SUPABASE_DB_URL is missing in .env. Run ${ORNG}make wizard${B_WI} first.${RSET}\n"
  exit 1
fi

DB_URL="$(get_env "SUPABASE_DB_URL")"
mkdir -p .state/db
rm -f .state/db_schema_v1.done

shopt -s nullglob
SQL_FILES=(database/*.sql)
shopt -u nullglob

if [ ${#SQL_FILES[@]} -eq 0 ]; then
  echo -e "${ORNG}⚠ No SQL files found in database/. ${NEOR}Skipping...${RSET}"
  exit 0
fi

for file in "${SQL_FILES[@]}"; do
  base="$(basename "$file")"
  hash_file=".state/db/${base}.sha256"
  current_hash="$(sha256sum "$file" | awk '{print $1}')"

  if [ -f "$hash_file" ] && [ "$(cat "$hash_file")" = "$current_hash" ]; then
    echo -e "${MINT}✓ Schema ${B_WI}'${LIME}${base}${B_WI}' ${MINT}is already applied and unchanged. ${NEOR}Skipping...${RSET}"
    continue
  fi

  echo -e "${BABY}➔ ${MINT}Applying ${file}...${RSET}"
  if OUTPUT="$(docker_cmd run --rm -i postgres:16-alpine psql "$DB_URL" -v ON_ERROR_STOP=1 < "$file" 2>&1)"; then
    printf '%s' "$current_hash" > "$hash_file"
    echo -e "${LIME}✓ Success (${file})${RSET}"
  else
    echo -e "${BLOD}❌ ERROR applying ${file}:${RSET}\n${OUTPUT}"
    exit 1
  fi
done

echo -e "\n${LIME}✓ Supabase blueprints processed successfully!${RSET} 🐢"
