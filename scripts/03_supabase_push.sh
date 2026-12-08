#!/bin/bash
# **************************************************************************** #
#                                                                              #
#                                                    ▒▓              ▓▒        #
#    03_supabase_push.sh                            ▒▒ ▓▓▓        ▓▓▓ ▒▒       #
#                                                   ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒       #
#    By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█        #
#                                                    ███████░░░░███████        #
#    Created: 2026/12/08 11:32:12 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░       #
#    Updated: 2026/12/08 11:41:02 by Mapache            ▒ ░██  ██░ ▒           #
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
mkdir -p .state

# Check if all 4 core tables already exist
EXISTING_TABLES="$(docker_cmd run --rm postgres:16-alpine \
  psql "$DB_URL" -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('articles','drafts','metrics','editorial_playbook');" 2>/dev/null || echo "0")"

if [ "$EXISTING_TABLES" = "4" ] && [ -f ".state/db_schema_v1.done" ]; then
  echo -e "${MINT}✓ Supabase tables & Playbook v1 are already initialized. ${NEOR}Skipping...${RSET}"
  exit 0
fi

for file in database/*.sql; do
  echo -e "${BABY}➔ ${MINT}Applying ${file}...${RSET}"
  if OUTPUT="$(docker_cmd run --rm -i postgres:16-alpine psql "$DB_URL" -v ON_ERROR_STOP=1 < "$file" 2>&1)"; then
    echo -e "${LIME}✓ Success (${file})${RSET}"
  else
    echo -e "${BLOD}❌ ERROR applying ${file}:${RSET}\n${OUTPUT}"
    exit 1
  fi
done

touch .state/db_schema_v1.done
echo -e "\n${LIME}✓ Supabase blueprints processed successfully!${RSET} 🐢"
