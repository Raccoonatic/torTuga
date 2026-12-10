#!/bin/bash
# **************************************************************************** #
#                                                                              #
#                                                    ▒▓              ▓▒        #
#    06_phase3_sync.sh                              ▒▒ ▓▓▓        ▓▓▓ ▒▒       #
#                                                   ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒       #
#    By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█        #
#                                                    ███████░░░░███████        #
#    Created: 2026/12/09 15:24:15 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░       #
#    Updated: 2026/12/10 11:28:25 by Mapache            ▒ ░██  ██░ ▒           #
#                                                          ██████              #
#                                                                              #
# **************************************************************************** #

set -euo pipefail
source "$(dirname "$0")/lib_ui.sh"

banner "Phase 3 Sync (Bio-Link & IG State)"

mkdir -p .state

# ------------------------------------------------------------------------------
# 1. Sync Brand PNG Assets into bio/assets/ (Idempotent)
# ------------------------------------------------------------------------------
if [ -d "bio" ]; then
  mkdir -p bio/assets/tuga
  rm -f bio/logo.png

  ASSET_PAIRS=(
    ".assets/Brand/.png/Tuga_BannerW_SHADOW.png|bio/assets/banner.png"
    ".assets/Brand/.png/Logo+Logotype.png|bio/assets/logo.png"
    ".assets/Brand/.png/Tuga_main.png|bio/assets/tuga/Tuga_main.png"
    ".assets/Brand/.png/Tuga/Tuga_caffeine.png|bio/assets/tuga/Tuga_caffeine.png"
    ".assets/Brand/.png/Tuga/Tuga_extra.png|bio/assets/tuga/Tuga_extra.png"
    ".assets/Brand/.png/Tuga/Tuga_fullbody.png|bio/assets/tuga/Tuga_fullbody.png"
    ".assets/Brand/.png/Tuga/Tuga_insane.png|bio/assets/tuga/Tuga_insane.png"
    ".assets/Brand/.png/Tuga/Tuga_poker.png|bio/assets/tuga/Tuga_poker.png"
    ".assets/Brand/.png/Tuga/Tuga_sass.png|bio/assets/tuga/Tuga_sass.png"
    ".assets/Brand/.png/Tuga/Tuga_skeptic.png|bio/assets/tuga/Tuga_skeptic.png"
  )

  SYNCED_COUNT=0
  for pair in "${ASSET_PAIRS[@]}"; do
    SRC_FILE="${pair%%|*}"
    DST_FILE="${pair##*|}"
    if [ ! -f "$SRC_FILE" ]; then
      echo -e "${ORNG}⚠ Missing brand asset: ${B_WI}${SRC_FILE}${RSET}"
      continue
    fi
    SRC_HASH="$(sha256sum "$SRC_FILE" | awk '{print $1}')"
    DST_HASH="$( [ -f "$DST_FILE" ] && sha256sum "$DST_FILE" | awk '{print $1}' || echo "" )"
    if [ "$SRC_HASH" != "$DST_HASH" ]; then
      cp "$SRC_FILE" "$DST_FILE"
      SYNCED_COUNT=$((SYNCED_COUNT + 1))
    fi
  done

  if [ "$SYNCED_COUNT" -eq 0 ]; then
    echo -e "${MINT}✓ Bio-Link assets in ${B_WI}'${LIME}bio/assets/${B_WI}' ${MINT}are up to date. ${NEOR}Skipping...${RSET}"
  else
    echo -e "${LIME}✓ Synced ${SYNCED_COUNT} brand asset(s) into bio/assets/.${RSET}"
  fi
fi

# ------------------------------------------------------------------------------
# 2. Auto-inject SUPABASE_URL & SUPABASE_ANON_KEY into bio/index.html via sed
# ------------------------------------------------------------------------------
BIO_HTML="bio/index.html"
if [ -f "$BIO_HTML" ]; then
  if env_is_set "SUPABASE_URL" && env_is_set "SUPABASE_ANON_KEY"; then
    SB_URL="$(get_env "SUPABASE_URL")"
    SB_URL="${SB_URL%/}"
    SB_ANON="$(get_env "SUPABASE_ANON_KEY")"

    DESIRED_HASH="$(printf '%s|%s' "$SB_URL" "$SB_ANON" | sha256sum | awk '{print $1}')"
    STATE_HASH_FILE=".state/bio_config.sha256"

    if [ -f "$STATE_HASH_FILE" ] \
       && [ "$(cat "$STATE_HASH_FILE")" = "$DESIRED_HASH" ] \
       && ! grep -q "YOUR-PROJECT-REF" "$BIO_HTML" \
       && ! grep -q "YOUR-SUPABASE-ANON-KEY" "$BIO_HTML"; then
      echo -e "${MINT}✓ Bio-Link ${B_WI}'${LIME}${BIO_HTML}${B_WI}' ${MINT}is already wired to Supabase. ${NEOR}Skipping...${RSET}"
    else
      ESC_URL="$(printf '%s' "$SB_URL" | sed 's/[&|\\]/\\&/g')"
      ESC_ANON="$(printf '%s' "$SB_ANON" | sed 's/[&|\\]/\\&/g')"

      sed -i -E "s|^([[:space:]]*const SUPABASE_URL = ').*(';)|\1${ESC_URL}\2|" "$BIO_HTML"
      sed -i -E "s|^([[:space:]]*const SUPABASE_ANON_KEY = ').*(';)|\1${ESC_ANON}\2|" "$BIO_HTML"

      printf '%s' "$DESIRED_HASH" > "$STATE_HASH_FILE"
      echo -e "${LIME}✓ Injected SUPABASE_URL & SUPABASE_ANON_KEY into ${BIO_HTML}!${RSET}"
      echo -e "${BABY}  ➔ Deploy free on Cloudflare Pages:${B_WI} git add bio/ && git commit -m 'Wire bio page' && git push${RSET}"
      echo -e "${NEOR}    (Cloudflare Pages: Framework=None | Build command=empty | Output directory=bio)${RSET}"
    fi
  else
    echo -e "${ORNG}⚠ SUPABASE_URL or SUPABASE_ANON_KEY missing — skipping ${BIO_HTML} injection.${RSET}"
  fi
else
  echo -e "${ORNG}⚠ ${BIO_HTML} not found — skipping Bio-Link sync.${RSET}"
fi

# ------------------------------------------------------------------------------
# 3. Seed Meta (IG + FB Page) & Threads Credentials into Supabase system_state
# ------------------------------------------------------------------------------
if env_is_set "SUPABASE_URL" && env_is_set "SUPABASE_SERVICE_ROLE_KEY"; then
  SB_URL="$(get_env "SUPABASE_URL")"
  SB_URL="${SB_URL%/}"
  SB_KEY="$(get_env "SUPABASE_SERVICE_ROLE_KEY")"

  CUR_STATE="$(curl -sS --max-time 15 \
    "${SB_URL}/rest/v1/system_state?id=eq.1&select=meta_system_user_token,fb_page_id,fb_page_access_token,ig_user_id,threads_user_id,threads_access_token" \
    -H "apikey: ${SB_KEY}" \
    -H "Authorization: Bearer ${SB_KEY}" 2>/dev/null || echo "[]")"

  PATCH_JSON="{}"

  # Sync Meta Business System User + Facebook Page + Instagram Business ID
  if env_is_set "META_SYSTEM_USER_TOKEN"; then
    ENV_META="$(get_env "META_SYSTEM_USER_TOKEN")"
    ENV_FBPID="$(get_env "FB_PAGE_ID")"
    ENV_FBPTOK="$(get_env "FB_PAGE_ACCESS_TOKEN")"
    ENV_IGUID="$(get_env "INSTAGRAM_USER_ID")"

    DB_META="$(printf '%s' "$CUR_STATE" | jq -r '.[0].meta_system_user_token // empty' 2>/dev/null || true)"
    DB_IGUID="$(printf '%s' "$CUR_STATE" | jq -r '.[0].ig_user_id // empty' 2>/dev/null || true)"

    if [ "$DB_META" = "$ENV_META" ] && [ "$DB_IGUID" = "$ENV_IGUID" ]; then
      echo -e "${MINT}✓ Supabase ${B_WI}'${LIME}system_state${B_WI}' ${MINT}already has current Meta (IG + FB) credentials. ${NEOR}Skipping...${RSET}"
    else
      PATCH_JSON="$(printf '%s' "$PATCH_JSON" | jq \
        --arg mtok "$ENV_META" \
        --arg fbpid "$ENV_FBPID" \
        --arg fbptok "$ENV_FBPTOK" \
        --arg iguid "$ENV_IGUID" \
        '. + {meta_system_user_token: $mtok, fb_page_id: ($fbpid | select(. != "") // null), fb_page_access_token: ($fbptok | select(. != "") // null), ig_user_id: ($iguid | select(. != "") // null)}')"
    fi
  fi

  # Seed Threads token only if empty in DB (so auto-refreshed tokens in Supabase are never overwritten)
  if env_is_set "THREADS_USER_ID" && env_is_set "THREADS_ACCESS_TOKEN"; then
    ENV_THUID="$(get_env "THREADS_USER_ID")"
    ENV_THTOK="$(get_env "THREADS_ACCESS_TOKEN")"
    DB_THTOK="$(printf '%s' "$CUR_STATE" | jq -r '.[0].threads_access_token // empty' 2>/dev/null || true)"
    DB_THUID="$(printf '%s' "$CUR_STATE" | jq -r '.[0].threads_user_id // empty' 2>/dev/null || true)"

    if [ -n "$DB_THTOK" ] && [ "$DB_THUID" = "$ENV_THUID" ]; then
      echo -e "${MINT}✓ Supabase ${B_WI}'${LIME}system_state${B_WI}' ${MINT}already has an active Threads token. ${NEOR}Skipping...${RSET}"
    else
      PATCH_JSON="$(printf '%s' "$PATCH_JSON" | jq \
        --arg thuid "$ENV_THUID" \
        --arg thtok "$ENV_THTOK" \
        '. + {threads_user_id: $thuid, threads_access_token: $thtok}')"
    fi
  fi

  if [ "$PATCH_JSON" != "{}" ]; then
    if curl -fsS --max-time 15 -X PATCH "${SB_URL}/rest/v1/system_state?id=eq.1" \
      -H "apikey: ${SB_KEY}" \
      -H "Authorization: Bearer ${SB_KEY}" \
      -H "Content-Type: application/json" \
      -H "Prefer: return=minimal" \
      -d "$PATCH_JSON" >/dev/null; then
      echo -e "${LIME}✓ Synced Meta (IG + FB) & Threads credentials into Supabase system_state!${RSET}"
    else
      echo -e "${ORNG}⚠ Could not seed system_state (workflows will still fall back to .env).${RSET}"
    fi
  fi
fi
