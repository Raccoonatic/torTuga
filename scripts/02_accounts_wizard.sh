#!/bin/bash
# **************************************************************************** #
#                                                                              #
#                                                    ▒▓              ▓▒        #
#    02_accounts_wizard.sh                          ▒▒ ▓▓▓        ▓▓▓ ▒▒       #
#                                                   ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒       #
#    By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█        #
#                                                    ███████░░░░███████        #
#    Created: 2026/12/08 11:32:54 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░       #
#    Updated: 2026/12/08 11:41:11 by Mapache            ▒ ░██  ██░ ▒           #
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

echo -e "\n${LIME}✓ Account & API Key Wizard complete!${RSET}"
