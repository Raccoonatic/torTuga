#!/bin/bash
# **************************************************************************** #
#                                                                              #
#                                                    ▒▓              ▓▒        #
#    06_phase3_sync.sh                              ▒▒ ▓▓▓        ▓▓▓ ▒▒       #
#                                                   ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒       #
#    By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█        #
#                                                    ███████░░░░███████        #
#    Created: 2026/12/09 15:24:15 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░       #
#    Updated: 2026/12/13 12:04:42 by Mapache            ▒ ░██  ██░ ▒           #
#                                                          ██████              #
#                                                                              #
# **************************************************************************** #

set -euo pipefail
source "$(dirname "$0")/lib_ui.sh"

while IFS= read -r line || [[ -n "$line" ]]; do
  [[ -z "$line" || "$line" == \#* || "$line" != *=* ]] && continue
  key="${line%%=*}"
  val="${line#*=}"
  [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] && export "${key}=${val}"
done < .env

SB_URL="${SUPABASE_URL%/}"
SB_KEY="${SUPABASE_SERVICE_ROLE_KEY}"

# 1. Sync Brand PNGs to bio/assets/
echo -e "${CYAN}Syncing brand PNGs into bio/assets/...${RSET}"
mkdir -p bio/assets/tuga
[[ -f .assets/Brand/.png/Tuga_BannerW_SHADOW.png ]] && cp -f .assets/Brand/.png/Tuga_BannerW_SHADOW.png bio/assets/banner.png
[[ -f .assets/Brand/.png/Logo+Logotype.png ]]       && cp -f .assets/Brand/.png/Logo+Logotype.png bio/assets/logo.png
[[ -f .assets/Brand/.png/Tuga_main.png ]]           && cp -f .assets/Brand/.png/Tuga_main.png bio/assets/tuga/Tuga_main.png
if [[ -d .assets/Brand/.png/Tuga ]]; then
  cp -f .assets/Brand/.png/Tuga/*.png bio/assets/tuga/ 2>/dev/null || true
fi

# 2. Auto-inject SUPABASE_URL & SUPABASE_ANON_KEY into bio/index.html
if [[ -f bio/index.html && -n "${SB_URL:-}" && -n "${SUPABASE_ANON_KEY:-}" ]]; then
  sed -i "s|const SUPABASE_URL = '.*';|const SUPABASE_URL = '${SB_URL}';|" bio/index.html
  sed -i "s|const SUPABASE_ANON_KEY = '.*';|const SUPABASE_ANON_KEY = '${SUPABASE_ANON_KEY}';|" bio/index.html
  echo -e "  ${LIME}✓ Wired bio/index.html to ${SB_URL}${RSET}"
fi

# 3. Auto-provision Owner Admin Auth Account + `admin_users` Allowlist Entry
if [[ -n "${ADMIN_EMAIL:-}" && -n "${SB_URL:-}" && -n "${SB_KEY:-}" ]]; then
  echo -e "${CYAN}Provisioning Newsroom Owner (${ADMIN_EMAIL}) in Supabase Auth & allowlist...${RSET}"
  if [[ -n "${ADMIN_PASSWORD:-}" ]]; then
    curl -sS -X POST "${SB_URL}/auth/v1/admin/users" \
      -H "apikey: ${SB_KEY}" \
      -H "Authorization: Bearer ${SB_KEY}" \
      -H "Content-Type: application/json" \
      -d "$(jq -n --arg e "$ADMIN_EMAIL" --arg p "$ADMIN_PASSWORD" '{email:$e,password:$p,email_confirm:true}')" \
      >/dev/null || true
  fi

  curl -sS -X POST "${SB_URL}/rest/v1/admin_users" \
    -H "apikey: ${SB_KEY}" \
    -H "Authorization: Bearer ${SB_KEY}" \
    -H "Content-Type: application/json" \
    -H "Prefer: resolution=merge-duplicates" \
    -d "$(jq -n --arg e "${ADMIN_EMAIL,,}" '{email:$e,role:"owner"}')" \
    >/dev/null
  echo -e "  ${LIME}✓ Owner allowlisted in admin_users${RSET}"
fi

# 3b. Auto-discover LinkedIn Person URN if token exists but URN/enabled flag was missed
if [[ -n "${LINKEDIN_ACCESS_TOKEN:-}" && -z "${LINKEDIN_PERSON_URN:-}" ]]; then
  echo -e "${CYAN}Auto-discovering LinkedIn Person URN from access token...${RSET}"
  LI_ME=$(curl -sS "https://api.linkedin.com/v2/userinfo" -H "Authorization: Bearer ${LINKEDIN_ACCESS_TOKEN}" || true)
  LI_SUB=$(echo "$LI_ME" | jq -r '.sub // empty' 2>/dev/null || true)
  if [[ -n "$LI_SUB" ]]; then
    export LINKEDIN_PERSON_URN="urn:li:person:${LI_SUB}"
    export LINKEDIN_ENABLED="true"
    grep -q '^LINKEDIN_PERSON_URN=' .env \
      && sed -i "s|^LINKEDIN_PERSON_URN=.*|LINKEDIN_PERSON_URN=${LINKEDIN_PERSON_URN}|" .env \
      || echo "LINKEDIN_PERSON_URN=${LINKEDIN_PERSON_URN}" >> .env
    grep -q '^LINKEDIN_ENABLED=' .env \
      && sed -i "s|^LINKEDIN_ENABLED=.*|LINKEDIN_ENABLED=true|" .env \
      || echo "LINKEDIN_ENABLED=true" >> .env
    echo -e "  ${LIME}✓ Discovered LinkedIn URN: ${LINKEDIN_PERSON_URN}${RSET}"
  else
    echo -e "  ${YELLOW}! LinkedIn /v2/userinfo failed (token may be missing openid/profile scope or expired): ${LI_ME}${RSET}"
  fi
fi

# 4. Non-destructively seed system_state (id=1) with all configured social platforms
echo -e "${CYAN}Syncing system_state platform credentials to Supabase...${RSET}"
PAYLOAD=$(jq -n \
  --arg site "${PUBLIC_SITE_URL:-https://tortugademente.pages.dev}" \
  --arg meta "${META_SYSTEM_USER_TOKEN:-}" \
  --arg fbid "${FB_PAGE_ID:-}" \
  --arg fbtok "${FB_PAGE_ACCESS_TOKEN:-}" \
  --arg igid "${INSTAGRAM_USER_ID:-}" \
  --arg thid "${THREADS_USER_ID:-}" \
  --arg thtok "${THREADS_ACCESS_TOKEN:-}" \
  --arg liurn "${LINKEDIN_PERSON_URN:-}" \
  --arg litok "${LINKEDIN_ACCESS_TOKEN:-}" \
  --arg tttok "${TIKTOK_ACCESS_TOKEN:-}" \
  --arg ttref "${TIKTOK_REFRESH_TOKEN:-}" \
  --argjson ig_story "$([[ "${IG_STORY_ENABLED:-true}" == "true" ]] && echo true || echo false)" \
  --argjson fb_story "$([[ "${FB_STORY_ENABLED:-true}" == "true" ]] && echo true || echo false)" \
  --argjson li_on "$([[ "${LINKEDIN_ENABLED:-false}" == "true" ]] && echo true || echo false)" \
  --argjson tt_on "$([[ "${TIKTOK_ENABLED:-false}" == "true" ]] && echo true || echo false)" \
  '
  {
    public_site_url: $site,
    ig_story_enabled: $ig_story,
    fb_story_enabled: $fb_story,
    linkedin_enabled: $li_on,
    tiktok_enabled: $tt_on
  }
  + (if $meta  != "" then {meta_system_user_token: $meta, ig_access_token: $meta} else {} end)
  + (if $fbid  != "" then {fb_page_id: $fbid} else {} end)
  + (if $fbtok != "" then {fb_page_access_token: $fbtok} else {} end)
  + (if $igid  != "" then {ig_user_id: $igid} else {} end)
  + (if $thid  != "" then {threads_user_id: $thid} else {} end)
  + (if $thtok != "" then {threads_access_token: $thtok} else {} end)
  + (if $liurn != "" then {linkedin_person_urn: $liurn} else {} end)
  + (if $litok != "" then {linkedin_access_token: $litok} else {} end)
  + (if $tttok != "" then {tiktok_access_token: $tttok} else {} end)
  + (if $ttref != "" then {tiktok_refresh_token: $ttref} else {} end)
  '
)

curl -sS -X PATCH "${SB_URL}/rest/v1/system_state?id=eq.1" \
  -H "apikey: ${SB_KEY}" \
  -H "Authorization: Bearer ${SB_KEY}" \
  -H "Content-Type: application/json" \
  -H "Prefer: return=minimal" \
  -d "$PAYLOAD" >/dev/null

echo -e "${LIME}✓ Phase/v2 sync complete!${RSET}"
