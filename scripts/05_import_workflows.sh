#!/bin/bash
# **************************************************************************** #
#                                                                              #
#                                                    ▒▓              ▓▒        #
#    05_import_workflows.sh                         ▒▒ ▓▓▓        ▓▓▓ ▒▒       #
#                                                   ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒       #
#    By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█        #
#                                                    ███████░░░░███████        #
#    Created: 2026/12/08 11:54:39 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░       #
#    Updated: 2026/12/09 16:07:20 by Mapache            ▒ ░██  ██░ ▒           #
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

# Wait until n8n finishes DB migrations (readiness endpoint + brief SQLite settle window)
echo -e "${BABY}➔ Waiting for n8n and SQLite migrations to finish...${RSET}"
READY=0
for _ in $(seq 1 60); do
  if curl -fsS http://localhost:5678/healthz/readiness >/dev/null 2>&1 \
     || (curl -fsS http://localhost:5678/healthz >/dev/null 2>&1 \
         && docker_cmd logs tortuga-n8n 2>&1 | grep -q "Editor is now accessible"); then
    READY=1
    break
  fi
  sleep 1
done

if [ "$READY" -ne 1 ]; then
  echo -e "${BLOD}Error${B_WI}: n8n did not become ready within 60 seconds. Check ${ORNG}docker logs tortuga-n8n${B_WI}.${RSET}\n"
  exit 1
fi

sleep 3
mkdir -p .state/workflows

NEEDS_RESTART=0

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
    NEEDS_RESTART=1
    echo -e "${LIME}✓ Imported ${base} successfully!${RSET}"
  else
    echo -e "${BLOD}❌ Failed to import ${base}.${RSET}"
    exit 1
  fi
done

# Auto-publish background scheduled workflows (manual workflows stay on-demand)
AUTO_PUBLISH_IDS=(
  "tortugaPhase2TelegramLoop"
  "tortugaPhase2QueueDispatcher"
  "tortugaPhase3TokenRefresh"
)

for wf_id in "${AUTO_PUBLISH_IDS[@]}"; do
  # Only publish if a workflow JSON declaring this id exists in workflows/
  if ! grep -q "\"id\"[[:space:]]*:[[:space:]]*\"${wf_id}\"" workflows/*.json 2>/dev/null; then
    continue
  fi

  pub_marker=".state/workflows/${wf_id}.published"
  if [ -f "$pub_marker" ] && [ "$NEEDS_RESTART" -eq 0 ]; then
    echo -e "${MINT}✓ Background workflow ${B_WI}'${LIME}${wf_id}${B_WI}' ${MINT}is already published. ${NEOR}Skipping...${RSET}"
    continue
  fi

  echo -e "${BABY}➔ Publishing background workflow ${MINT}${wf_id}${BABY}...${RSET}"
  if docker_cmd exec -u node tortuga-n8n n8n publish:workflow --id="${wf_id}" >/dev/null 2>&1; then
    touch "$pub_marker"
    NEEDS_RESTART=1
    echo -e "${LIME}✓ Published ${wf_id}!${RSET}"
  else
    echo -e "${ORNG}⚠ Could not auto-publish ${wf_id} (you can publish it from http://localhost:5678).${RSET}"
  fi
done

if [ "$NEEDS_RESTART" -eq 1 ]; then
  echo -e "${BABY}➔ Reloading tortuga-n8n so updated schedules take effect...${RSET}"
  docker_cmd restart tortuga-n8n >/dev/null
  for _ in $(seq 1 30); do
    if curl -fsS http://localhost:5678/healthz >/dev/null 2>&1; then
      break
    fi
    sleep 1
  done
  echo -e "${LIME}✓ tortuga-n8n reloaded with all active schedules!${RSET}"
fi

echo -e "\n${LIME}✓ All workflows synced & background listeners published! Open ${BABY}http://localhost:5678${LIME}.${RSET}"
