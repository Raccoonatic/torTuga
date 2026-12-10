#!/bin/bash
# **************************************************************************** #
#                                                                              #
#                                                    ▒▓              ▓▒        #
#    02_accounts_wizard.sh                          ▒▒ ▓▓▓        ▓▓▓ ▒▒       #
#                                                   ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒       #
#    By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█        #
#                                                    ███████░░░░███████        #
#    Created: 2026/12/08 11:32:54 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░       #
#    Updated: 2026/12/09 23:53:57 by Mapache            ▒ ░██  ██░ ▒           #
#                                                          ██████              #
#                                                                              #
# **************************************************************************** #

set -euo pipefail
source "$(dirname "$0")/lib_ui.sh"

banner "Interactive Account & Keys Wizard (Version A)"
ensure_env_file

# --- STEP 0: Core Runtime & Auto-Generated Encryption Key ---
if ! env_is_set "GENERIC_TIMEZONE"; then
  upsert_env "GENERIC_TIMEZONE" "Europe/Lisbon"
  upsert_env "TZ" "Europe/Lisbon"
fi

if env_is_set "N8N_ENCRYPTION_KEY"; then
  echo -e "${MINT}✓ Step 0 [n8n Encryption Key] is already configured. ${NEOR}Skipping...${RSET}"
else
  echo -e "${BABY}➔ Generating a secure random N8N_ENCRYPTION_KEY automatically...${RSET}"
  upsert_env "N8N_ENCRYPTION_KEY" "$(openssl rand -hex 24)"
  echo -e "${LIME}✓ Generated and saved to .env!${RSET}"
fi

divider

# --- STEP 1: SUPABASE (Database + pgvector Memory) ---
if env_is_set "SUPABASE_URL" && env_is_set "SUPABASE_SERVICE_ROLE_KEY" && env_is_set "SUPABASE_DB_URL"; then
  echo -e "${MINT}✓ Step 1 [Supabase Database & Keys] is already configured. ${NEOR}Skipping...${RSET}"
else
  echo -e "${YELL}[STEP 1/4] SUPABASE — Central Database & Vector Memory (€0 Free Tier)${RSET}\n"
  echo -e "${B_WI}Create a free account and a new project at:${BABY} https://supabase.com${RSET}"
  echo -e "${NEOR}Tip: Pick West EU (Ireland) or Central EU (Frankfurt) for low latency from Portugal."
  echo -e "Save your database password somewhere safe when creating the project.${RSET}\n"
  wait_enter "Once your Supabase project finishes provisioning, press Enter to continue..."

  if ! env_is_set "SUPABASE_URL"; then
    echo -e "${B_WI}From your Supabase dashboard, go to: ${ORNG}Project Settings >> Data API (or API)${RSET}"
    echo -e "${B_WI}Copy the ${MINT}Project URL${B_WI}. It should look like:\n  ${BABY}https://abcdefghijklmno.supabase.co${RSET}\n"
    VAL="$(prompt_value "Paste your Supabase Project URL:")"
    upsert_env "SUPABASE_URL" "$VAL"
  fi

  if ! env_is_set "SUPABASE_SERVICE_ROLE_KEY"; then
    echo -e "\n${B_WI}On the same API page, copy the ${PINK}service_role${B_WI} secret key (keep it private!)."
    echo -e "It usually starts with ${BABY}eyJhbGciOi...${B_WI} or ${BABY}sb_secret_...${RSET}\n"
    VAL="$(prompt_secret "Paste your Supabase service_role key:")"
    upsert_env "SUPABASE_SERVICE_ROLE_KEY" "$VAL"
  fi

  if ! env_is_set "SUPABASE_DB_URL"; then
    echo -e "\n${B_WI}Now click the ${ORNG}Connect${B_WI} button at the top of Supabase >> ${ORNG}Session pooler${B_WI} >> copy the URI."
    echo -e "(Replace [YOUR-PASSWORD] inside the URI with your real Supabase DB password.)"
    echo -e "It should look like:\n  ${BABY}postgresql://postgres.xxxxx:YOURPASS@aws-0-eu-west-1.pooler.supabase.com:5432/postgres${RSET}\n"
    VAL="$(prompt_secret "Paste your full Supabase Session Pooler URI:")"
    upsert_env "SUPABASE_DB_URL" "$VAL"
  fi

  echo -e "\n${LIME}✓ Supabase credentials saved to .env!${RSET}"
fi

divider

# --- STEP 2: GOOGLE AI STUDIO (Gemini Free Tier) ---
if env_is_set "GEMINI_API_KEY"; then
  echo -e "${MINT}✓ Step 2 [Google Gemini API Key] is already configured. ${NEOR}Skipping...${RSET}"
else
  echo -e "${YELL}[STEP 2/4] GOOGLE AI STUDIO — Pitch Room Writer & Embeddings (€0 Free Tier)${RSET}\n"
  echo -e "${B_WI}Sign in with your Google account at:${BABY} https://aistudio.google.com${RSET}\n"
  wait_enter "Once you are logged into Google AI Studio, press Enter to continue..."

  echo -e "${B_WI}Click ${ORNG}Get API key >> Create API key${B_WI}."
  echo -e "The resulting key should look like:\n  ${BABY}AIzaSyDxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx${RSET}\n"
  VAL="$(prompt_secret "Paste your Gemini API Key:")"
  upsert_env "GEMINI_API_KEY" "$VAL"
  echo -e "\n${LIME}✓ Gemini API Key saved to .env!${RSET}"
fi

divider

# --- STEP 3: GROQ CONSOLE (Fast Utility LLM) ---
if env_is_set "GROQ_API_KEY"; then
  echo -e "${MINT}✓ Step 3 [Groq API Key] is already configured. ${NEOR}Skipping...${RSET}"
else
  echo -e "${YELL}[STEP 3/4] GROQ CONSOLE — Fast Scoring, Fact Sheet & Critic (€0 Free Tier)${RSET}\n"
  echo -e "${B_WI}Create a free account at:${BABY} https://console.groq.com${RSET}\n"
  wait_enter "Once you have accessed the Groq dashboard, press Enter to continue..."

  echo -e "${B_WI}Go to ${ORNG}API Keys >> Create API Key${B_WI}."
  echo -e "The resulting key should look like:\n  ${BABY}gsk_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx${RSET}\n"
  VAL="$(prompt_secret "Paste your Groq API Key:")"
  upsert_env "GROQ_API_KEY" "$VAL"
  echo -e "\n${LIME}✓ Groq API Key saved to .env!${RSET}"
fi

divider

# --- STEP 4: TELEGRAM BOT (Human Approval Gate) ---
if env_is_set "TELEGRAM_BOT_TOKEN" && env_is_set "TELEGRAM_CHAT_ID"; then
  echo -e "${MINT}✓ Step 4 [Telegram Bot & Chat ID] is already configured. ${NEOR}Skipping...${RSET}"
else
  echo -e "${YELL}[STEP 4/4] TELEGRAM BOT — Draft Review & Approval Gate (€0)${RSET}\n"
  echo -e "${B_WI}1. Open Telegram and message ${BABY}@BotFather${B_WI}."
  echo -e "2. Send ${ORNG}/newbot${B_WI}, give it a name (e.g., ${MINT}TorTuga Newsroom${B_WI}) and a username ending in ${ORNG}bot${B_WI}."
  echo -e "3. Copy the HTTP API token BotFather replies with."
  echo -e "4. Open your brand-new bot in Telegram and hit ${ORNG}Start${B_WI} (send any message so it can reply to you).${RSET}\n"
  wait_enter "Once you have created the bot and sent it a message, press Enter to continue..."

  if ! env_is_set "TELEGRAM_BOT_TOKEN"; then
    echo -e "${B_WI}The bot token should look like:\n  ${BABY}1234567890:AAHxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx${RSET}\n"
    VAL="$(prompt_secret "Paste your Telegram Bot Token:")"
    upsert_env "TELEGRAM_BOT_TOKEN" "$VAL"
  fi

  if ! env_is_set "TELEGRAM_CHAT_ID"; then
    echo -e "\n${B_WI}Now message ${BABY}@userinfobot${B_WI} on Telegram to get your numeric Chat ID (e.g., ${BABY}987654321${B_WI}).${RSET}\n"
    VAL="$(prompt_value "Paste your Telegram numeric Chat ID:")"
    upsert_env "TELEGRAM_CHAT_ID" "$VAL"
  fi

  # Live smoke test ping to confirm credentials work immediately
  echo -e "\n${BABY}➔ Sending a test ping to your Telegram bot...${RSET}"
  TG_TOKEN="$(get_env "TELEGRAM_BOT_TOKEN")"
  TG_CHAT="$(get_env "TELEGRAM_CHAT_ID")"
  if curl -sS -X POST "https://api.telegram.org/bot${TG_TOKEN}/sendMessage" \
      -d "chat_id=${TG_CHAT}" \
      --data-urlencode "text=🐢 A TorTuga Demente CLI connected! Phase 1 sandbox ready." \
      | jq -e '.ok == true' >/dev/null 2>&1; then
    echo -e "${LIME}✓ Telegram test message delivered! Check your phone.${RSET}"
  else
    echo -e "${ORNG}⚠ Could not verify Telegram ping (double-check token/chat_id or make sure you tapped Start on your bot).${RSET}"
  fi
fi

divider

# --- STEP 5: CLOUDFLARE WORKERS AI (Phase 2 Editorial Image Gen — €0 Free Tier) ---
if env_is_set "CLOUDFLARE_ACCOUNT_ID" && env_is_set "CLOUDFLARE_API_TOKEN"; then
  echo -e "${MINT}✓ Step 5 [Cloudflare Workers AI] is already configured. ${NEOR}Skipping...${RSET}"
else
  echo -e "${YELL}[STEP 5/6] CLOUDFLARE WORKERS AI — Editorial Images (€0 / 10,000 Neurons/day)${RSET}\n"
  echo -e "${B_WI}Create or log into a free Cloudflare account at:${BABY} https://dash.cloudflare.com${RSET}"
  echo -e "${NEOR}(No credit card required for the free Workers AI tier.)${RSET}\n"
  wait_enter "Once you are on the Cloudflare dashboard, press Enter to continue..."

  if ! env_is_set "CLOUDFLARE_ACCOUNT_ID"; then
    echo -e "${B_WI}Go to: ${ORNG}AI >> Workers AI >> Use REST API${RSET}"
    echo -e "${B_WI}Copy your ${MINT}Account ID${B_WI} (a 32-character hex string).${RSET}\n"
    VAL="$(prompt_value "Paste your Cloudflare Account ID:")"
    upsert_env "CLOUDFLARE_ACCOUNT_ID" "$VAL"
  fi

  if ! env_is_set "CLOUDFLARE_API_TOKEN"; then
    echo -e "\n${B_WI}On the same page, click ${ORNG}Create a Workers AI API Token${B_WI} (permission: ${MINT}Workers AI: Read${B_WI}) and copy it.${RSET}\n"
    VAL="$(prompt_secret "Paste your Cloudflare Workers AI API Token:")"
    upsert_env "CLOUDFLARE_API_TOKEN" "$VAL"
  fi

  if ! env_is_set "CF_IMAGE_MODEL"; then
    upsert_env "CF_IMAGE_MODEL" "@cf/black-forest-labs/flux-2-dev"
  fi

  echo -e "\n${LIME}✓ Cloudflare Workers AI credentials saved to .env!${RSET}"
fi

divider

# --- STEP 6: CLOUDFLARE TUNNEL (Optional — Public HTTPS Webhook for Telegram Buttons) ---
if env_is_set "CLOUDFLARE_TUNNEL_TOKEN" && env_is_set "WEBHOOK_URL"; then
  echo -e "${MINT}✓ Step 6 [Cloudflare Tunnel & Webhook URL] is already configured. ${NEOR}Skipping...${RSET}"
else
  echo -e "${YELL}[STEP 6/6] CLOUDFLARE TUNNEL — Public Webhook for Telegram Buttons (Optional Now)${RSET}\n"
  echo -e "${B_WI}Needed for interactive Telegram ${MINT}[Approve / Edit / Reroll / Reject]${B_WI} callbacks."
  echo -e "${NEOR}You can skip this for now and re-run ${ORNG}make wizard${NEOR} later when ready.${RSET}\n"
  echo -e -n "${MINT}Configure Cloudflare Tunnel now? ${B_WI}[y/N]: ${RSET}"
  read -r SETUP_TUNNEL || true
  echo ""

  if [[ "${SETUP_TUNNEL,,}" == "y" || "${SETUP_TUNNEL,,}" == "yes" ]]; then
    echo -e "${B_WI}In Cloudflare Dashboard, go to: ${ORNG}Zero Trust >> Networks >> Tunnels >> Create a tunnel >> Cloudflared${RSET}"
    echo -e "${B_WI}Point a public hostname (e.g., ${BABY}https://n8n.yourdomain.com${B_WI}) to service ${ORNG}http://n8n:5678${B_WI}.${RSET}\n"
    wait_enter "Once your tunnel is created and you have the connector token, press Enter..."

    if ! env_is_set "CLOUDFLARE_TUNNEL_TOKEN"; then
      VAL="$(prompt_secret "Paste your Cloudflare Tunnel Token:")"
      upsert_env "CLOUDFLARE_TUNNEL_TOKEN" "$VAL"
    fi

    if ! env_is_set "WEBHOOK_URL"; then
      echo -e "\n${B_WI}Enter the public HTTPS URL you assigned to n8n (e.g., ${BABY}https://n8n.yourdomain.com/${B_WI}).${RSET}\n"
      VAL="$(prompt_value "Paste your n8n public WEBHOOK_URL:")"
      upsert_env "WEBHOOK_URL" "${VAL%/}/"
    fi

    echo -e "\n${LIME}✓ Cloudflare Tunnel config saved! Remember to uncomment 'cloudflared' in docker-compose.yml.${RSET}"
  else
    echo -e "${ORNG}⚠ Skipping Cloudflare Tunnel for now. Run ${B_WI}make wizard${ORNG} anytime to add it later.${RSET}"
  fi
fi

divider

# --- STEP 7: META BUSINESS SUITE — INSTAGRAM + FACEBOOK PAGE (1 Never-Expiring Token, €0) ---
if env_is_set "META_SYSTEM_USER_TOKEN" && env_is_set "FB_PAGE_ID" && env_is_set "FB_PAGE_ACCESS_TOKEN" && env_is_set "INSTAGRAM_USER_ID"; then
  IG_LBL="$(get_env "INSTAGRAM_USERNAME")"
  FB_LBL="$(get_env "FB_PAGE_NAME")"
  echo -e "${MINT}✓ Step 7 [Meta IG${IG_LBL:+ (@${IG_LBL})} + FB Page${FB_LBL:+ (${FB_LBL})}] is already configured. ${NEOR}Skipping...${RSET}"
else
  echo -e "${YELL}[STEP 7/9] META PUBLISHING — INSTAGRAM + FACEBOOK PAGE (Never-Expiring Token, €0)${RSET}\n"
  echo -e "${B_WI}One never-expiring Business System User token publishes automatically to BOTH"
  echo -e "your ${MINT}Instagram Professional account${B_WI} and your ${BABY}Facebook Page${B_WI} (no App Review needed).${RSET}"
  echo -e -n "${MINT}Configure Instagram + Facebook Page publishing now? ${B_WI}[Y/n]: ${RSET}"
  read -r SETUP_META || true
  echo ""

  if [[ -z "${SETUP_META}" || "${SETUP_META,,}" == "y" || "${SETUP_META,,}" == "yes" ]]; then
    echo -e "${ORNG}--- PART A: Link Your Accounts & Create the Meta App (First-Time Setup) ---${RSET}"
    echo -e "${B_WI}1) Confirm your Instagram account is a ${MINT}Professional (Business/Creator)${B_WI} account and linked"
    echo -e "   to your ${BABY}Facebook Page${B_WI} inside the same ${PURP}Meta Business Portfolio${B_WI}:"
    echo -e "   Check here: ${BABY}https://business.facebook.com/latest/settings/instagram_account${RSET}"
    echo -e "2) Open Meta for Developers: ${BABY}https://developers.facebook.com/${RSET}"
    echo -e "   • If new, click ${ORNG}Get Started${B_WI} (top-right) and finish registering your Meta Developer account."
    echo -e "   • Once logged in, click ${ORNG}My Apps${B_WI} (top-right) >> ${ORNG}Create App${B_WI}."
    echo -e "3) In the Create App wizard:"
    echo -e "   • ${MINT}App name:${B_WI} e.g. ${MINT}TorTuga Demente${B_WI}"
    echo -e "   • ${MINT}Use cases:${B_WI} tick ${ORNG}Manage messaging & content on Instagram${B_WI} AND ${ORNG}Manage everything on your Page${B_WI}"
    echo -e "     (if only one appears, pick ${ORNG}Other${B_WI} >> ${ORNG}Business${B_WI}, then add Instagram & Facebook Login for Business)."
    echo -e "   • ${MINT}Business portfolio:${B_WI} select your ${PURP}TorTuga Demente${B_WI} Business Portfolio >> finish creating the app.${RSET}\n"
    wait_enter "Once your Meta App exists and is linked to your Business Portfolio, press Enter..."

    echo -e "${ORNG}--- PART B: Generate One Never-Expiring System User Token ---${RSET}"
    echo -e "${B_WI}4) Open Meta Business Settings (System Users):"
    echo -e "   ${BABY}https://business.facebook.com/latest/settings/system_users${RSET}"
    echo -e "   (Make sure your ${PURP}TorTuga Demente${B_WI} Business Portfolio is selected in the top-left dropdown.)"
    echo -e "5) Click ${ORNG}Add${B_WI}:"
    echo -e "   • Name: ${MINT}TorTuga_Publisher${B_WI}  |  Role: ${ORNG}Admin${B_WI}  >>  click ${ORNG}Create system user${B_WI}."
    echo -e "6) Select ${MINT}TorTuga_Publisher${B_WI} and click ${ORNG}Assign assets${B_WI}:"
    echo -e "   • Under ${ORNG}Apps${B_WI} -> pick your Meta App -> toggle ${MINT}Full control / Manage app${B_WI}."
    echo -e "   • Under ${ORNG}Pages${B_WI} -> pick your Facebook Page -> toggle ${MINT}Full control / Manage Page${B_WI}."
    echo -e "   • Under ${ORNG}Instagram accounts${B_WI} (if listed separately) -> pick your IG -> toggle ${MINT}Full control${B_WI}."
    echo -e "   • Click ${ORNG}Save changes${B_WI}."
    echo -e "7) Still on ${MINT}TorTuga_Publisher${B_WI}, click ${ORNG}Generate token${B_WI}:"
    echo -e "   • App: select your Meta App."
    echo -e "   • Token expiration: select ${MINT}Never${B_WI}."
    echo -e "   • Permissions: tick ALL of these:"
    echo -e "     ${MINT}pages_show_list${B_WI}, ${MINT}pages_read_engagement${B_WI}, ${MINT}pages_manage_posts${B_WI},"
    echo -e "     ${MINT}instagram_basic${B_WI}, ${MINT}instagram_content_publish${B_WI}, ${MINT}instagram_manage_insights${B_WI}"
    echo -e "   • Click ${ORNG}Generate token${B_WI} and copy it immediately (Meta only shows it once!).${RSET}\n"
    wait_enter "Once you have copied the System User token, press Enter..."

    META_VER="$(get_env "META_GRAPH_VERSION")"
    META_VER="${META_VER:-v25.0}"

    while true; do
      META_TOKEN="$(prompt_secret "Paste your never-expiring Meta System User Access Token:")"
      echo -e "${BABY}➔ Querying Meta Graph API (${META_VER}) to auto-discover your Facebook Page & Instagram IDs...${RSET}"

      ACCOUNTS_RESP="$(curl -sS --max-time 20 -G \
        "https://graph.facebook.com/${META_VER}/me/accounts" \
        --data-urlencode "fields=id,name,access_token,instagram_business_account{id,username}" \
        --data-urlencode "access_token=${META_TOKEN}" 2>/dev/null || true)"

      API_ERR="$(printf '%s' "$ACCOUNTS_RESP" | jq -r '.error.message // empty' 2>/dev/null || true)"
      PAGE_COUNT="$(printf '%s' "$ACCOUNTS_RESP" | jq -r '(.data // []) | length' 2>/dev/null || echo "0")"

      if [ -z "$API_ERR" ] && [ "$PAGE_COUNT" -gt 0 ]; then
        SEL_IDX=0
        if [ "$PAGE_COUNT" -gt 1 ]; then
          echo -e "\n${B_WI}Multiple Facebook Pages found on this System User:${RSET}"
          for i in $(seq 0 $((PAGE_COUNT - 1))); do
            P_NAME="$(printf '%s' "$ACCOUNTS_RESP" | jq -r ".data[$i].name")"
            P_IG="$(printf '%s' "$ACCOUNTS_RESP" | jq -r ".data[$i].instagram_business_account.username // \"no linked IG\"")"
            echo -e "  ${MINT}$((i + 1)))${B_WI} ${P_NAME} ${NEOR}(IG: @${P_IG})${RSET}"
          done
          echo -e -n "\n${MINT}Choose Page number [1-${PAGE_COUNT}]: ${RSET}"
          read -r PICK_NUM || true
          SEL_IDX=$(( ${PICK_NUM:-1} - 1 ))
        fi

        FB_PID="$(printf '%s' "$ACCOUNTS_RESP" | jq -r ".data[${SEL_IDX}].id // empty")"
        FB_PNAME="$(printf '%s' "$ACCOUNTS_RESP" | jq -r ".data[${SEL_IDX}].name // empty")"
        FB_PTOK="$(printf '%s' "$ACCOUNTS_RESP" | jq -r ".data[${SEL_IDX}].access_token // empty")"
        IG_UID="$(printf '%s' "$ACCOUNTS_RESP" | jq -r ".data[${SEL_IDX}].instagram_business_account.id // empty")"
        IG_UNAME="$(printf '%s' "$ACCOUNTS_RESP" | jq -r ".data[${SEL_IDX}].instagram_business_account.username // empty")"

        upsert_env "META_GRAPH_VERSION" "$META_VER"
        upsert_env "INSTAGRAM_GRAPH_VERSION" "$META_VER"
        upsert_env "META_SYSTEM_USER_TOKEN" "$META_TOKEN"
        upsert_env "FB_PAGE_ID" "$FB_PID"
        upsert_env "FB_PAGE_NAME" "$FB_PNAME"
        upsert_env "FB_PAGE_ACCESS_TOKEN" "$FB_PTOK"
        upsert_env "FB_PUBLISH_ENABLED" "true"
        upsert_env "IG_PUBLISH_MODE" "live"

        echo -e "\n${LIME}✓ Connected Facebook Page: ${BABY}${FB_PNAME}${LIME} (Page ID: ${B_WI}${FB_PID}${LIME})${RSET}"

        if [ -n "$IG_UID" ]; then
          upsert_env "INSTAGRAM_USER_ID" "$IG_UID"
          [ -n "$IG_UNAME" ] && upsert_env "INSTAGRAM_USERNAME" "$IG_UNAME"
          echo -e "${LIME}✓ Connected Instagram Business: ${MINT}@${IG_UNAME:-account}${LIME} (IG ID: ${B_WI}${IG_UID}${LIME})${RSET}"
          echo -e "${NEOR}(Both IG & FB now run off your never-expiring Meta System User credentials!)${RSET}"
          break
        else
          echo -e "${ORNG}⚠ Facebook Page was found, but Meta returned NO linked Instagram Business Account on it.${RSET}"
          echo -e "${B_WI}Fix: In ${BABY}business.facebook.com${B_WI} -> ${ORNG}System Users >> TorTuga_Publisher >> Assign assets${B_WI},"
          echo -e "assign your ${MINT}Instagram account${B_WI} (and confirm IG is linked to ${BABY}${FB_PNAME}${B_WI} in Page Settings).${RSET}"
          echo -e -n "${ORNG}Re-check this same token after assigning Instagram? ${B_WI}[Y/n]: ${RSET}"
          read -r RECHECK_IG || true
          echo ""
          if [[ "${RECHECK_IG,,}" == "n" || "${RECHECK_IG,,}" == "no" ]]; then
            echo -e "${ORNG}⚠ Saved Facebook Page only for now. Re-run ${B_WI}make wizard${ORNG} once Instagram is linked.${RSET}"
            break
          fi
        fi
      else
        if [ -n "$API_ERR" ]; then
          echo -e "${BLOD}❌ Meta API error:${B_WI} ${API_ERR}${RSET}"
        else
          echo -e "${BLOD}❌ Token worked, but 0 Facebook Pages were returned.${RSET}"
          echo -e "${B_WI}Make sure you assigned your ${BABY}Facebook Page${B_WI} to ${MINT}TorTuga_Publisher${B_WI} via ${ORNG}Assign assets${B_WI} and ticked ${MINT}pages_show_list${B_WI}.${RSET}"
        fi
        echo -e -n "${ORNG}Try again? ${B_WI}[Y/n]: ${RSET}"
        read -r RETRY_META || true
        echo ""
        if [[ "${RETRY_META,,}" == "n" || "${RETRY_META,,}" == "no" ]]; then
          if ! env_is_set "IG_PUBLISH_MODE"; then upsert_env "IG_PUBLISH_MODE" "dry_run"; fi
          echo -e "${ORNG}⚠ Skipping Meta IG/FB for now. Run ${B_WI}make wizard${ORNG} anytime to retry.${RSET}"
          break
        fi
      fi
    done
  else
    if ! env_is_set "IG_PUBLISH_MODE"; then upsert_env "IG_PUBLISH_MODE" "dry_run"; fi
    echo -e "${ORNG}⚠ Skipping Instagram + Facebook setup for now. Run ${B_WI}make wizard${ORNG} later.${RSET}"
  fi
fi

divider

# --- STEP 8: THREADS PUBLISHING (Phase 3 — Built-in User Token Generator, €0) ---
if env_is_set "THREADS_USER_ID" && env_is_set "THREADS_ACCESS_TOKEN"; then
  TH_LBL="$(get_env "THREADS_USERNAME")"
  echo -e "${MINT}✓ Step 8 [Threads API${TH_LBL:+ (@${TH_LBL})}] is already configured. ${NEOR}Skipping...${RSET}"
else
  echo -e "${YELL}[STEP 8/9] THREADS PUBLISHING — Official Threads API (€0, Auto-Refreshed)${RSET}\n"
  echo -e "${B_WI}Meta runs Threads on a separate API (${BABY}graph.threads.com${B_WI}) with a built-in token button."
  echo -e "Our n8n guard workflow refreshes your 60-day Threads token automatically every 15 days.${RSET}"
  echo -e -n "${MINT}Configure Threads auto-publishing now? ${B_WI}[Y/n]: ${RSET}"
  read -r SETUP_TH || true
  echo ""

  if [[ -z "${SETUP_TH}" || "${SETUP_TH,,}" == "y" || "${SETUP_TH,,}" == "yes" ]]; then
    echo -e "${B_WI}1) Go to ${BABY}https://developers.facebook.com/apps/${B_WI} -> click ${ORNG}Create App${B_WI}."
    echo -e "   • App name: ${MINT}TorTuga Threads${B_WI}"
    echo -e "   • Use case: tick ${ORNG}Access the Threads API${B_WI} >> Next >> Business Portfolio (optional or select yours) >> Create App."
    echo -e "2) In the left sidebar open: ${ORNG}Use cases >> Access the Threads API >> Customize${B_WI}."
    echo -e "   • Under ${ORNG}Permissions${B_WI}, click Add on: ${MINT}threads_basic${B_WI} and ${MINT}threads_content_publish${B_WI} (plus ${MINT}threads_manage_insights${B_WI} for Phase 4)."
    echo -e "3) Invite your Threads account as a Tester (required in Dev Mode — zero App Review needed):"
    echo -e "   • Left sidebar: ${ORNG}App roles >> Roles >> Add People >> Threads Tester${B_WI} -> enter ${MINT}@tortugademente${B_WI}."
    echo -e "   • Open Threads (phone or web): ${ORNG}Settings >> Account >> Website permissions >> Invites${B_WI} -> tap ${MINT}Accept${B_WI}."
    echo -e "   • (Make sure your Threads profile is set to ${MINT}Public${B_WI}.)"
    echo -e "4) Back in your Meta App Dashboard:"
    echo -e "   • Go to ${ORNG}Use cases >> Access the Threads API >> Customize >> Settings${B_WI}."
    echo -e "   • Scroll to ${ORNG}User Token Generator${B_WI} -> click ${ORNG}Generate Access Token${B_WI} next to ${MINT}@tortugademente${B_WI}."
    echo -e "   • Approve the pop-up and copy the long-lived token (${MINT}TH...${B_WI}).${RSET}\n"
    wait_enter "Once you have accepted the Tester invite and copied the Threads token, press Enter..."

    while true; do
      TH_TOKEN="$(prompt_secret "Paste your 60-day Threads Access Token:")"
      echo -e "${BABY}➔ Verifying Threads token & fetching Threads User ID automatically...${RSET}"

      TH_RESP="$(curl -sS --max-time 15 -G \
        "https://graph.threads.com/v1.0/me" \
        --data-urlencode "fields=id,username" \
        --data-urlencode "access_token=${TH_TOKEN}" 2>/dev/null || true)"

      TH_UID="$(printf '%s' "$TH_RESP" | jq -r '.id // empty' 2>/dev/null || true)"
      TH_USER="$(printf '%s' "$TH_RESP" | jq -r '.username // empty' 2>/dev/null || true)"

      if [ -n "$TH_UID" ]; then
        upsert_env "THREADS_ACCESS_TOKEN" "$TH_TOKEN"
        upsert_env "THREADS_USER_ID" "$TH_UID"
        [ -n "$TH_USER" ] && upsert_env "THREADS_USERNAME" "$TH_USER"
        upsert_env "THREADS_PUBLISH_ENABLED" "true"
        echo -e "\n${LIME}✓ Connected Threads: ${MINT}@${TH_USER:-account}${LIME} (Threads ID: ${B_WI}${TH_UID}${LIME})!${RSET}"
        break
      else
        TH_ERR="$(printf '%s' "$TH_RESP" | jq -r '.error.message // empty' 2>/dev/null || true)"
        echo -e "${BLOD}❌ Threads token verification failed:${B_WI} ${TH_ERR:-Could not reach graph.threads.com}${RSET}"
        echo -e -n "${ORNG}Try pasting another Threads token? ${B_WI}[Y/n]: ${RSET}"
        read -r RETRY_TH || true
        echo ""
        if [[ "${RETRY_TH,,}" == "n" || "${RETRY_TH,,}" == "no" ]]; then
          upsert_env "THREADS_PUBLISH_ENABLED" "false"
          echo -e "${ORNG}⚠ Skipping Threads for now. Run ${B_WI}make wizard${ORNG} anytime to add it later.${RSET}"
          break
        fi
      fi
    done
  else
    if ! env_is_set "THREADS_PUBLISH_ENABLED"; then upsert_env "THREADS_PUBLISH_ENABLED" "false"; fi
    echo -e "${ORNG}⚠ Skipping Threads setup for now. Run ${B_WI}make wizard${ORNG} later.${RSET}"
  fi
fi

divider

# --- STEP 9: BIO-LINK PUBLIC ANON KEY (Auto-injected into bio/index.html) ---
if env_is_set "SUPABASE_ANON_KEY"; then
  echo -e "${MINT}✓ Step 9 [Bio-Link Public Anon Key] is already configured. ${NEOR}Skipping...${RSET}"
else
  echo -e "${YELL}[STEP 9/9] BIO-LINK SOURCE INDEX — Supabase Public Key (€0 Cloudflare Pages)${RSET}\n"
  echo -e "${B_WI}Used automatically to wire ${MINT}bio/index.html${B_WI} (RLS restricts this key strictly to published posts)."
  echo -e "In Supabase Dashboard, go to: ${ORNG}Project Settings >> API Keys${RSET}"
  echo -e "Copy your ${MINT}anon / public${B_WI} key (or ${MINT}Publishable key${B_WI} on the newer Supabase UI).${RSET}\n"
  VAL="$(prompt_value "Paste your Supabase public Anon/Publishable Key:")"
  upsert_env "SUPABASE_ANON_KEY" "$VAL"
  echo -e "\n${LIME}✓ Supabase public key saved to .env!${RSET}"
fi

echo -e "\n${LIME}✓ Account & API Key Wizard complete!${RSET}"
