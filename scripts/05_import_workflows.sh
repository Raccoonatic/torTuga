#!/bin/bash
# **************************************************************************** #
#                                                                              #
#                                                    ▒▓              ▓▒        #
#    05_import_workflows.sh                         ▒▒ ▓▓▓        ▓▓▓ ▒▒       #
#                                                   ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒       #
#    By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█        #
#                                                    ███████░░░░███████        #
#    Created: 2026/12/08 11:54:39 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░       #
#    Updated: 2026/12/12 23:22:55 by Mapache            ▒ ░██  ██░ ▒           #
#                                                          ██████              #
#                                                                              #
# **************************************************************************** #

set -euo pipefail
source "$(dirname "$0")/lib_ui.sh"

mkdir -p .state/workflows

# Wait until tortuga-n8n is healthy
echo -e "${CYAN}Waiting for tortuga-n8n to be ready...${RSET}"
for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:5678/healthz >/dev/null 2>&1; then
    sleep 2
    break
  fi
  sleep 2
done

# 1. Clean up stale .state hashes & deactivate any legacy Phase 1-3 workflow IDs inside n8n
LEGACY_IDS=(
  "tortugaPhase1Sandbox"
  "tortugaPhase2VisualFactory"
  "tortugaPhase2TelegramLoop"
  "tortugaPhase2QueueDispatcher"
  "tortugaPhase3TokenRefresh"
)
for legacy_id in "${LEGACY_IDS[@]}"; do
  docker_cmd exec -u node tortuga-n8n n8n unpublish:workflow --id="$legacy_id" >/dev/null 2>&1 || true
done

for state_file in .state/workflows/*.sha256; do
  [[ -e "$state_file" ]] || continue
  base=$(basename "$state_file" .sha256)
  if [[ ! -f "workflows/${base}" ]]; then
    rm -f "$state_file"
    echo -e "  ${YELLOW}✓ Cleared stale marker for removed legacy workflow: ${base}${RSET}"
  fi
done

# 2. Import only current workflows/*.json (SHA-256 tracked)
CHANGED=false
for wf in workflows/*.json; do
  [[ -e "$wf" ]] || continue
  fname=$(basename "$wf")
  new_hash=$(sha256sum "$wf" | awk '{print $1}')
  old_hash=$(cat ".state/workflows/${fname}.sha256" 2>/dev/null || echo "")

  if [[ "$new_hash" != "$old_hash" ]]; then
    echo -e "  Importing ${CYAN}${fname}${RSET}..."
    docker_cmd cp "$wf" "tortuga-n8n:/tmp/${fname}"
    docker_cmd exec -u node tortuga-n8n n8n import:workflow --input="/tmp/${fname}" >/dev/null
    docker_cmd exec -u 0 tortuga-n8n rm -f "/tmp/${fname}" >/dev/null 2>&1 || true
    echo "$new_hash" > ".state/workflows/${fname}.sha256"
    CHANGED=true
    echo -e "  ${LIME}✓ Imported ${fname}${RSET}"
  else
    echo -e "  ${LIME}✓ Unchanged ${fname}${RSET}"
  fi
done

# 3. Auto-publish all 5 active v2 workflows (cron + webhooks)
ACTIVE_V2_IDS=(
  "tortugaV2VisualFactory"
  "tortugaV2NewsroomApi"
  "tortugaV2OmniPublisher"
  "tortugaV2TokenGuard"
  "tortugaV2IntelligenceLoop"
)
for wf_id in "${ACTIVE_V2_IDS[@]}"; do
  docker_cmd exec -u node tortuga-n8n n8n publish:workflow --id="$wf_id" >/dev/null 2>&1 || true
done

if [[ "$CHANGED" == "true" ]]; then
  echo -e "${CYAN}Restarting tortuga-n8n to activate updated v2 schedules & webhooks...${RSET}"
  docker_cmd restart tortuga-n8n >/dev/null
fi

echo -e "${LIME}✓ All 5 TorTuga v2 workflows synced & published!${RSET}"
