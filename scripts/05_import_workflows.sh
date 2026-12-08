#!/bin/bash
# **************************************************************************** #
#                                                                              #
#                                                    ▒▓              ▓▒        #
#    05_import_workflows.sh                         ▒▒ ▓▓▓        ▓▓▓ ▒▒       #
#                                                   ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒       #
#    By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█        #
#                                                    ███████░░░░███████        #
#    Created: 2026/12/08 11:54:39 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░       #
#    Updated: 2026/12/08 11:55:10 by Mapache            ▒ ░██  ██░ ▒           #
#                                                          ██████              #
#                                                                              #
# **************************************************************************** #

set -euo pipefail
source "$(dirname "$0")/lib_ui.sh"

banner "n8n Workflow Auto-Import"

if ! docker_cmd ps --format '{{.Names}}' | grep -q '^tortuga-n8n$'; then
  echo -e "${BLOD}Error${B_WI}: Container '${LIME}tortuga-n8n${B_WI}' is not running. Run ${ORNG}make up${B_WI} first.${RSET}\n"
  exit 1
fi

shopt -s nullglob
FILES=(workflows/*.json)
shopt -u nullglob

if [ ${#FILES[@]} -eq 0 ]; then
  echo -e "${ORNG}⚠ No workflow JSON files found in workflows/. ${NEOR}Skipping...${RSET}"
  exit 0
fi

# Wait until n8n's HTTP health endpoint responds (ensures DB migrations finished on fresh start)
echo -e "${BABY}➔ Waiting for n8n to be ready...${RSET}"
READY=0
for _ in $(seq 1 30); do
  if curl -fsS http://localhost:5678/healthz >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 1
done

if [ "$READY" -ne 1 ]; then
  echo -e "${BLOD}Error${B_WI}: n8n did not become ready within 30 seconds. Check ${ORNG}docker logs tortuga-n8n${B_WI}.${RSET}\n"
  exit 1
fi

mkdir -p .state/workflows

for file in "${FILES[@]}"; do
  base="$(basename "$file")"
  hash_file=".state/workflows/${base}.sha256"
  current_hash="$(sha256sum "$file" | awk '{print $1}')"

  if [ -f "$hash_file" ] && [ "$(cat "$hash_file")" = "$current_hash" ]; then
    echo -e "${MINT}✓ Workflow ${B_WI}'${LIME}${base}${B_WI}' ${MINT}is already imported and unchanged. ${NEOR}Skipping...${RSET}"
    continue
  fi

  echo -e "${BABY}➔ Importing ${MINT}${base}${BABY} into n8n...${RSET}"
  if docker_cmd exec -u node tortuga-n8n n8n import:workflow --input="/home/node/workflows/${base}"; then
    printf '%s' "$current_hash" > "$hash_file"
    echo -e "${LIME}✓ Imported ${base} successfully!${RSET}"
  else
    echo -e "${BLOD}❌ Failed to import ${base}.${RSET}"
    exit 1
  fi
done

echo -e "\n${LIME}✓ All workflows synced! Open ${BABY}http://localhost:5678${LIME} and click Execute Workflow.${RSET}"
