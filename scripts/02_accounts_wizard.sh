#!/bin/bash
# **************************************************************************** #
#                                                                              #
#                                                    ▒▓              ▓▒        #
#    02_accounts_wizard.sh                          ▒▒ ▓▓▓        ▓▓▓ ▒▒       #
#                                                   ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒       #
#    By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█        #
#                                                    ███████░░░░███████        #
#    Created: 2026/12/08 11:32:54 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░       #
#    Updated: 2026/12/12 18:38:45 by Mapache            ▒ ░██  ██░ ▒           #
#                                                          ██████              #
#                                                                              #
# **************************************************************************** #

set -euo pipefail
source "$(dirname "$0")/lib_ui.sh"

ENV_FILE=".env"
touch "$ENV_FILE"

set_env() {
  local key="$1"
  local val="$2"
  local escaped
  escaped=$(printf '%s\n' "$val" | sed -e 's/[\/&]/\\&/g')
  if grep -qE "^${key}=" "$ENV_FILE" 2>/dev/null; then
    sed -i "s|^${key}=.*|${key}=${escaped}|" "$ENV_FILE"
  else
    printf '%s=%s\n' "$key" "$val" >> "$ENV_FILE"
  fi
  export "${key}=${val}"
}

get_env() {
  grep -E "^$1=" "$ENV_FILE" 2>/dev/null | tail -n1 | cut -d'=' -f2- || true
}

prompt_val() {
  local var_name="$1"
  local prompt_text="$2"
  local default_val="${3:-}"
  local secret="${4:-false}"
  local current
  current=$(get_env "$var_name")
  if [[ -n "$current" ]]; then
    return 0
  fi
  local input=""
  if [[ "$secret" == "true" ]]; then
    read -r -s -p "  ${prompt_text}: " input
    echo ""
  else
    if [[ -n "$default_val" ]]; then
      read -r -p "  ${prompt_text} [${default_val}]: " input
      input="${input:-$default_val}"
    else
      read -r -p "  ${prompt_text}: " input
    fi
  fi
  input=$(echo "$input" | xargs)
  if [[ -n "$input" ]]; then
    set_env "$var_name" "$input"
  fi
}

echo -e "\n${MINT}━━━ A TorTuga Demente v2 — Turnkey Setup Wizard ━━━${RSET}"
echo -e "  Completed steps skip automatically. Values are saved to .env.\n"

# ---------------------------------------------------------------------------
# STEP 1: SUPABASE (Verified 2026 Dashboard Paths)
# ---------------------------------------------------------------------------
echo -e "${CYAN}[1/7] Supabase Database, Storage & Auth${RSET}"
if [[ -z "$(get_env SUPABASE_URL)" || -z "$(get_env SUPABASE_SERVICE_ROLE_KEY)" || -z "$(get_env SUPABASE_ANON_KEY)" || -z "$(get_env SUPABASE_DB_URL)" ]]; then
  echo "  In Supabase Dashboard (https://supabase.com/dashboard):"
  echo "  • Project URL: click 'Connect' (top bar) OR Project Settings -> Integrations -> Data API"
  echo "  • API Keys:    Project Settings -> API Keys (no separate 'Settings > API' page)"
  echo "                 - Publishable key (sb_publishable_...) -> Public/Anon Key"
  echo "                 - Secret key (sb_secret_...) or Legacy service_role -> Service Role Key"
  echo "  • DB URI:      click 'Connect' -> Session Pooler / Direct Postgres URI (postgresql://...)"
  echo "  • Lock Signups: Authentication -> Configuration -> Sign In / Providers ->"
  echo "                 toggle OFF 'Allow new users to sign up' -> Save"
  prompt_val SUPABASE_URL "Supabase Project URL (https://xxxx.supabase.co)"
  prompt_val SUPABASE_ANON_KEY "Supabase Publishable Key (sb_publishable_...)"
  prompt_val SUPABASE_SERVICE_ROLE_KEY "Supabase Secret / Service Role Key" "" true
  prompt_val SUPABASE_DB_URL "Supabase Postgres Connection URI (postgresql://...)" "" true
else
  echo -e "  ${LIME}✓ Supabase already configured${RSET}"
fi

# ---------------------------------------------------------------------------
# STEP 2: NEWSROOM CONTROL WEBAPP & PUBLIC SITE URL
# ---------------------------------------------------------------------------
echo -e "\n${CYAN}[2/7] Private Control Webapp & Public Site URL${RSET}"
if [[ -z "$(get_env NEWSROOM_WEBHOOK_SECRET)" ]]; then
  set_env NEWSROOM_WEBHOOK_SECRET "$(openssl rand -hex 24 2>/dev/null || head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  echo -e "  ${LIME}✓ Generated NEWSROOM_WEBHOOK_SECRET automatically${RSET}"
fi
if [[ -z "$(get_env ADMIN_EMAIL)" ]]; then
  echo "  Create your private owner login for the TorTuga Newsroom Control Webapp:"
  prompt_val ADMIN_EMAIL "Owner Email (allowlisted automatically)"
  prompt_val ADMIN_PASSWORD "Owner Password (min 8 chars)" "" true
else
  echo -e "  ${LIME}✓ Owner login ($(get_env ADMIN_EMAIL)) already configured${RSET}"
fi
prompt_val PUBLIC_SITE_URL "Public Website URL for all social links" "https://tortugademente.pages.dev"
prompt_val NEWSROOM_PORT "Local/VPS port for Newsroom Webapp" "8080"
if [[ -z "$(get_env NEWSROOM_PUBLIC_URL)" ]]; then
  echo "  Optional: paste your ArduMaker HTTPS URL once exposed (needed for TikTok Photo URL verification)."
  read -r -p "  Newsroom Public HTTPS URL (leave blank to add later): " nr_url
  [[ -n "${nr_url:-}" ]] && set_env NEWSROOM_PUBLIC_URL "$(echo "$nr_url" | sed 's:/*$::')"
fi

# ---------------------------------------------------------------------------
# STEP 3: OPENROUTER UNIFIED AI BRAIN
# ---------------------------------------------------------------------------
echo -e "\n${CYAN}[3/7] OpenRouter Unified AI (Writers' Room, Embeddings & Images)${RSET}"
if [[ -z "$(get_env OPENROUTER_API_KEY)" ]]; then
  echo "  In OpenRouter (https://openrouter.ai):"
  echo "  1. Settings -> Credits -> Add Credits (top up \$10 to unlock 1,000/day :free + paid balance)"
  echo "  2. API Keys -> Create API Key -> copy the key starting with sk-or-v1-"
  prompt_val OPENROUTER_API_KEY "OpenRouter API Key (sk-or-v1-...)" "" true
fi

OR_KEY="$(get_env OPENROUTER_API_KEY)"
if [[ -n "$OR_KEY" ]]; then
  OR_CRED=$(curl -sS "https://openrouter.ai/api/v1/credits" -H "Authorization: Bearer ${OR_KEY}" || true)
  OR_REM=$(echo "$OR_CRED" | jq -r 'if .data.total_credits != null then ((.data.total_credits - (.data.total_usage // 0)) * 100 | round / 100 | tostring) else "" end' 2>/dev/null || true)
  if [[ -n "$OR_REM" ]]; then
    echo -e "  ${LIME}✓ OpenRouter verified — remaining credit: \$${OR_REM}${RSET}"
  else
    echo -e "  ${YELLOW}! Could not verify OpenRouter credit balance right now (key saved)${RSET}"
  fi
fi

# Seed default OpenRouter model routing & schedule batch size if absent
[[ -z "$(get_env BATCH_SIZE)" ]]                && set_env BATCH_SIZE "2"
[[ -z "$(get_env OPENROUTER_UTILITY_MODEL)" ]]  && set_env OPENROUTER_UTILITY_MODEL "anthropic/claude-haiku-5.5"
[[ -z "$(get_env OPENROUTER_COMEDY_MODEL)" ]]   && set_env OPENROUTER_COMEDY_MODEL "anthropic/claude-sonnet-5.5"
[[ -z "$(get_env OPENROUTER_IMAGE_MODEL)" ]]    && set_env OPENROUTER_IMAGE_MODEL "black-forest-labs/flux.2-pro"
[[ -z "$(get_env OPENROUTER_IMAGE_FALLBACK)" ]] && set_env OPENROUTER_IMAGE_FALLBACK "google/gemini-2.5-flash-image-preview"
[[ -z "$(get_env OPENROUTER_EMBEDDING_MODEL)" ]] && set_env OPENROUTER_EMBEDDING_MODEL "openai/text-embedding-3-small"

# ---------------------------------------------------------------------------
# STEP 4: META BUSINESS SUITE (INSTAGRAM FEED/STORY + FACEBOOK FEED/STORY)
# ---------------------------------------------------------------------------
echo -e "\n${CYAN}[4/7] Meta Business Suite (Instagram + Facebook Page)${RSET}"
if [[ -z "$(get_env META_SYSTEM_USER_TOKEN)" || -z "$(get_env INSTAGRAM_USER_ID)" || -z "$(get_env FB_PAGE_ID)" ]]; then
  echo "  In Meta Business Suite (https://business.facebook.com):"
  echo "  1. Open your Business Portfolio -> Business settings -> System users (left sidebar)"
  echo "  2. Click '+Add' -> Admin role -> select the user -> 'Assign assets'"
  echo "     Assign your Meta App ('Manage app' Full control), Facebook Page, and Instagram account."
  echo "  3. Reload the page -> click 'Generate token' -> select your App -> Never expire ->"
  echo "     grant: pages_show_list, pages_read_engagement, pages_manage_posts,"
  echo "            instagram_basic, instagram_content_publish, instagram_manage_insights"
  prompt_val META_SYSTEM_USER_TOKEN "Meta System User Token (paste or leave blank to skip)" "" true

  META_TOK="$(get_env META_SYSTEM_USER_TOKEN)"
  if [[ -n "$META_TOK" ]]; then
    echo "  Querying Meta Graph API v25.0 to auto-discover Facebook Page & Instagram IDs..."
    ACCOUNTS_JSON=$(curl -sS "https://graph.facebook.com/v25.0/me/accounts?fields=id,name,access_token,instagram_business_account{id,username}" \
      -H "Authorization: Bearer ${META_TOK}" || true)
    FB_ID=$(echo "$ACCOUNTS_JSON" | jq -r '.data[0].id // empty' 2>/dev/null || true)
    FB_NAME=$(echo "$ACCOUNTS_JSON" | jq -r '.data[0].name // empty' 2>/dev/null || true)
    FB_TOK=$(echo "$ACCOUNTS_JSON" | jq -r '.data[0].access_token // empty' 2>/dev/null || true)
    IG_ID=$(echo "$ACCOUNTS_JSON" | jq -r '.data[0].instagram_business_account.id // empty' 2>/dev/null || true)
    IG_USER=$(echo "$ACCOUNTS_JSON" | jq -r '.data[0].instagram_business_account.username // empty' 2>/dev/null || true)

    if [[ -n "$FB_ID" && -n "$FB_TOK" ]]; then
      set_env FB_PAGE_ID "$FB_ID"
      set_env FB_PAGE_NAME "$FB_NAME"
      set_env FB_PAGE_ACCESS_TOKEN "$FB_TOK"
      set_env FB_PUBLISH_ENABLED "true"
      set_env FB_STORY_ENABLED "true"
      echo -e "  ${LIME}✓ Discovered Facebook Page: ${FB_NAME} (${FB_ID})${RSET}"
    else
      echo -e "  ${YELLOW}! Could not auto-discover FB Page. Check token permissions or Business asset assignment.${RSET}"
    fi
    if [[ -n "$IG_ID" ]]; then
      set_env INSTAGRAM_USER_ID "$IG_ID"
      set_env INSTAGRAM_USERNAME "$IG_USER"
      set_env IG_PUBLISH_MODE "live"
      set_env IG_STORY_ENABLED "true"
      echo -e "  ${LIME}✓ Discovered Instagram Business Account: @${IG_USER} (${IG_ID})${RSET}"
    fi
  fi
else
  echo -e "  ${LIME}✓ Meta IG (@$(get_env INSTAGRAM_USERNAME)) + FB ($(get_env FB_PAGE_NAME)) configured${RSET}"
fi

# ---------------------------------------------------------------------------
# STEP 5: THREADS API
# ---------------------------------------------------------------------------
echo -e "\n${CYAN}[5/7] Threads API${RSET}"
if [[ -z "$(get_env THREADS_ACCESS_TOKEN)" ]]; then
  echo "  In Meta for Developers (https://developers.facebook.com/apps):"
  echo "  • Open your Threads App -> Use cases -> Access the Threads API -> Customize -> Settings"
  echo "  • Under 'User Token Generator', generate a token for your @tortugademente account."
  read -r -p "  Configure Threads now? [y/N]: " ans_th
  if [[ "${ans_th,,}" == "y" ]]; then
    prompt_val THREADS_ACCESS_TOKEN "Threads Access Token" "" true
    TH_TOK="$(get_env THREADS_ACCESS_TOKEN)"
    if [[ -n "$TH_TOK" ]]; then
      TH_ME=$(curl -sS "https://graph.threads.net/v1.0/me?fields=id,username" -H "Authorization: Bearer ${TH_TOK}" || true)
      TH_ID=$(echo "$TH_ME" | jq -r '.id // empty' 2>/dev/null || true)
      TH_USER=$(echo "$TH_ME" | jq -r '.username // empty' 2>/dev/null || true)
      if [[ -n "$TH_ID" ]]; then
        set_env THREADS_USER_ID "$TH_ID"
        set_env THREADS_USERNAME "$TH_USER"
        set_env THREADS_PUBLISH_ENABLED "true"
        echo -e "  ${LIME}✓ Verified Threads: @${TH_USER} (${TH_ID})${RSET}"
      else
        echo -e "  ${YELLOW}! Threads /me check failed — verify token and re-run make wizard${RSET}"
      fi
    fi
  else
    set_env THREADS_PUBLISH_ENABLED "false"
  fi
else
  echo -e "  ${LIME}✓ Threads (@$(get_env THREADS_USERNAME)) already configured${RSET}"
fi

# ---------------------------------------------------------------------------
# STEP 6: LINKEDIN PERSONAL PROFILE (Zero App Review)
# ---------------------------------------------------------------------------
echo -e "\n${CYAN}[6/7] LinkedIn Personal Profile (Instant, Zero Review)${RSET}"
if [[ -z "$(get_env LINKEDIN_ACCESS_TOKEN)" ]]; then
  echo "  In LinkedIn Developer Portal:"
  echo "  1. Visit https://www.linkedin.com/developers/apps -> Create app"
  echo "  2. Open the 'Products' tab -> Request access (instant) for BOTH:"
  echo "     • 'Share on LinkedIn'"
  echo "     • 'Sign In with LinkedIn using OpenID Connect'"
  echo "  3. Visit https://www.linkedin.com/developers/tools/oauth -> 'Create token'"
  echo "     Select your app -> check scopes: openid, profile, w_member_social -> Request access token"
  read -r -p "  Configure LinkedIn now? [y/N]: " ans_li
  if [[ "${ans_li,,}" == "y" ]]; then
    prompt_val LINKEDIN_ACCESS_TOKEN "LinkedIn OAuth 2.0 Access Token" "" true
    LI_TOK="$(get_env LINKEDIN_ACCESS_TOKEN)"
    if [[ -n "$LI_TOK" ]]; then
      LI_ME=$(curl -sS "https://api.linkedin.com/v2/userinfo" -H "Authorization: Bearer ${LI_TOK}" || true)
      LI_SUB=$(echo "$LI_ME" | jq -r '.sub // empty' 2>/dev/null || true)
      LI_NAME=$(echo "$LI_ME" | jq -r '.name // empty' 2>/dev/null || true)
      if [[ -n "$LI_SUB" ]]; then
        set_env LINKEDIN_PERSON_URN "urn:li:person:${LI_SUB}"
        set_env LINKEDIN_ENABLED "true"
        echo -e "  ${LIME}✓ Verified LinkedIn Profile: ${LI_NAME} (urn:li:person:${LI_SUB})${RSET}"
      else
        echo -e "  ${YELLOW}! LinkedIn /v2/userinfo failed. Ensure 'openid' & 'profile' scopes were checked.${RSET}"
      fi
    fi
  else
    set_env LINKEDIN_ENABLED "false"
  fi
else
  echo -e "  ${LIME}✓ LinkedIn ($(get_env LINKEDIN_PERSON_URN)) already configured${RSET}"
fi

# ---------------------------------------------------------------------------
# STEP 7: TIKTOK PHOTO DRAFTS (Inbox MEDIA_UPLOAD — No Audit Needed)
# ---------------------------------------------------------------------------
echo -e "\n${CYAN}[7/7] TikTok Photo Drafts (Inbox Upload)${RSET}"
if [[ -z "$(get_env TIKTOK_ACCESS_TOKEN)" ]]; then
  echo "  In TikTok for Developers (https://developers.tiktok.com):"
  echo "  1. Manage apps -> Create app (or Sandbox) -> Add product: 'Content Posting API'"
  echo "     Ensure scope 'video.upload' is enabled (supports Photo MEDIA_UPLOAD inbox drafts)."
  echo "  2. In 'URL properties' widget -> verify URL Prefix: <YOUR_NEWSROOM_HTTPS_URL>/tiktok-media/"
  echo "     (Copy the verification filename + content below so newsroom serves it automatically.)"
  read -r -p "  Configure TikTok now? [y/N]: " ans_tt
  if [[ "${ans_tt,,}" == "y" ]]; then
    prompt_val TIKTOK_CLIENT_KEY "TikTok Client Key"
    prompt_val TIKTOK_CLIENT_SECRET "TikTok Client Secret" "" true
    prompt_val TIKTOK_VERIFY_FILENAME "TikTok Verification Filename (e.g. tiktokXXXX.txt, optional)"
    prompt_val TIKTOK_VERIFY_CONTENT "TikTok Verification File Content (optional)"
    prompt_val TIKTOK_ACCESS_TOKEN "TikTok User Access Token (video.upload)" "" true
    prompt_val TIKTOK_REFRESH_TOKEN "TikTok Refresh Token (for 12h auto-refresh)" "" true
    if [[ -n "$(get_env TIKTOK_ACCESS_TOKEN)" ]]; then
      set_env TIKTOK_ENABLED "true"
      echo -e "  ${LIME}✓ TikTok Photo Draft credentials saved${RSET}"
    fi
  else
    set_env TIKTOK_ENABLED "false"
  fi
else
  echo -e "  ${LIME}✓ TikTok Photo Drafts already configured${RSET}"
fi

echo -e "\n${LIME}✓ Wizard complete!${RSET}"
