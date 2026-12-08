<!-- ********************************************************************** -->
<!--                                                                        -->
<!--                                                 ▒▓              ▓▒     -->
<!-- pt-satire-architecture.md                      ▒▒ ▓▓▓        ▓▓▓ ▒▒    -->
<!--                                                ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒    -->
<!-- By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█     -->
<!--                                                 ███████░░░░███████     -->
<!-- Created: 2026/12/06 16:13:53 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░    -->
<!-- Updated: 2026/12/08 11:20:00 by Mapache            ▒ ░██  ██░ ▒        -->
<!--                                                       ██████           -->
<!--                                                                        -->
<!-- ********************************************************************** -->

---
document_type: project_architecture_and_roadmap
project_codename: torTuga
official_brand_name: A TorTuga Demente
unified_handle: "@tortugademente"
inspiration: El Chigüire Bipolar (satirical, deadpan, humor-first, real-news-grounded)
region: Portugal (primary spotlight: local PT news, PT-impacting & immigrant/diaspora stories), Brazil (secondary spotlight: major BR news under Internacionais), and Global (worldwide viral/major news)
language: Inclusive Lusophone Portuguese (balanced pt-PT & pt-BR adapted to story context; minimal regional slang)
categories:
  - Nacionais (#FF8800)
  - Política (#FF004C)
  - Internacionais (#00E5FF — Global + Brazil)
  - Gente (#C433FF)
  - Desporto (#1A85FF)
  - Espetáculo (#FFE600)
primary_channel: Instagram (4:5 JPEG news cards, 1080x1350)
future_channel: Custom Website (powered by the same central database)
target_cadence: 4 published posts/week (~17-18 posts/month)
deployment_model: Reproducible Git Repo + Interactive Makefile/Bash CLI Wizard (idempotent, resettable, machine-portable)
versions_documented:
  - A (Zero-Euro Sandbox)
  - C (Smart Splurge - Local Linux Host)
  - D (Hands-Off 24/7 Cloud VPS)
active_version: A (Zero-Euro Sandbox)
last_updated: 2026-12-08
---

# A TorTuga Demente — Architecture, CLI Deployment & Roadmap (Versions A, C, D)

> **Usage Note for AI Collaborators:** Treat this document as the single source of truth for the system's architecture, reproducible terminal setup, version differences, learning loops, and build phases. Pair with `brand-identity-notes.md` for visual assets and Satori card specs. All three versions (A, C, D) share the **exact same repository, CLI workflow, database schema, and learning architecture**. Upgrading `A -> C` swaps only AI API keys/model IDs in `.env`/n8n; upgrading `C -> D` clones the exact same repository onto a cloud VPS and runs `make`.

---

## 1. Non-Negotiable Core Principles

1. **Humor First, Zero Disinformation (Strict RAG Grounding):** Every satire piece must originate from a verified article scraped from trusted Portuguese, Brazilian, or global news outlets. The AI exaggerates real facts for comedic effect; it must never invent fake quotes, fabricated statistics, or believable misinformation.
2. **Mandatory Source Attribution:** Every generated record stores its original `source_url` and outlet name. Because Instagram captions do not support clickable URLs, captions cite the outlet and direct readers to an auto-updating bio-link index page (backed by Supabase) listing every satirical post alongside its real news source.
3. **Inclusive Lusophone Voice (Balanced `pt-PT` & `pt-BR`, Minimal Slang):** No hard ban on Brazilian Portuguese. To appeal to the widest possible audience—both across Portugal (including its large immigrant and Brazilian communities) and Portuguese speakers worldwide—default to clean, widely understood Portuguese with **minimal heavy regional slang** from either side of the Atlantic. Adapt naturally to context: lean toward `pt-PT` for Portugal-local stories, actively encourage `pt-BR` for Brazil-focused or Brazilian-culture stories, and use broadly accessible Portuguese for global topics. Keep register consistent *within* any individual post unless mixing is an intentional cultural gag.
4. **6 Official Categories & Tiered Geographic Scope:** Exactly **6 editorial categories**—`Nacionais`, `Política`, `Internacionais`, `Gente`, `Desporto`, and `Espetáculo`. Portugal remains the primary editorial spotlight (~60% PT/Diaspora), followed by Global (~25%) and Brazil (~15%). Brazilian stories are **not** segregated into a separate category; they live inside `Internacionais` (or `Espetáculo`/`Desporto`/`Gente` when topical) while `region_focus` (`PT`, `BR`, `PT-Diaspora`, `Global`) tracks origin internally.
5. **Separation of Concerns (Never Let Image AI Draw Layouts):** Image models generate only raw satirical artwork/photos. A deterministic JSX/SVG compositor (Satori) overlays the compact top-left logo + 2B wordmark, floating shadow-backed headline, single-line category label + 4-digit `#0001–#9999` glitch badge, and 65%-opacity tapered backwards-L tribal + Ben-Day half-frame into a compliant **1080x1350 (4:5) JPEG**.
6. **Human-in-the-Loop Gate:** The system stages finished drafts to Telegram; nothing publishes without manual approval.
7. **Database-First Design:** Every post, source link, draft, rejection reason, manual edit, and engagement snapshot is stored in Supabase (`Postgres + pgvector`) so the future website connects directly with zero data migration.
8. **Reproducible, Portable CLI-First Operations:** Everything—OS compatibility checks, dependency installation, interactive account/API key onboarding, Supabase SQL schema pushing, and Docker container lifecycle—is driven from the terminal via a **Makefile + modular Bash scripts** stored in Git. Cloning the repo on any fresh Ubuntu/Debian machine and running `make` recreates the entire stack step-by-step, skips already-completed steps automatically, and supports clean resets (`make reset` / `make rebirth`) for repeatable testing.

---

## 2. Universal System Architecture (Shared by Versions A, C, and D)

```text
[1. SIGNAL LAYER]
    Primary PT RSS (RTP, Público, Observador, Expresso, Renascença, Notícias ao Minuto)
    + Secondary BR RSS (G1, Folha de S.Paulo / UOL, BBC News Brasil)
    + Global & Espetáculo RSS (Reuters/BBC World, Variety/IGN/Blitz/Omelete)
    + Google Trends PT RSS (geo=PT, primary) & Google Trends BR RSS (geo=BR, secondary weight)
    + Google News PT/BR RSS + r/portugal, r/CasualPT & r/brasil RSS (cultural/diaspora mood radar only)
                                      │
                                      ▼
[2. GATE 1: TREND, REGION & SAFETY SCORER (Utility LLM)]
    • Deduplicates & clusters stories appearing across 2+ outlets + Trends spikes
    • Applies editorial weighting (Portugal primary > Global major > Brazil secondary)
    • Scrapes full verified article body (grounding context via Jina Reader)
    • Hard-blocks tragedies, deaths, and violent crime
    • Scores "Satire Potential" (1–10), assigns 1 of 6 categories (`Nacionais`, `Política`,
      `Internacionais`, `Gente`, `Desporto`, `Espetáculo`), tags `region_focus` & `target_variant`
                                      │
                                      ▼
[3. GATE 2: 3-AGENT WRITERS' ROOM] ◄── Dynamic Few-Shot Context (Supabase pgvector)
    1. Fact Extractor (Utility LLM): Grounded JSON Fact Sheet + verified source_url
    2. Pitch Room (Comedy LLM): Generates 5 distinct comedy angles in selected `target_variant` (low slang)
    3. Tone, Inclusivity & Misinfo Critic (Utility LLM): Filters heavy regional slang, unintended
       mid-post variant mixing, weak puns, or fake-news ambiguity
                                      │
                      ┌───────────────┴───────────────┐
                      ▼                               ▼
[4a. VISUAL FACTORY]                      [4b. CENTRAL BRAIN (Supabase)]
    • Editorial Image API (raw visual)        • Postgres CMS (headline, body, source_url, category, variant)
    • Satori Microservice (JSX -> 4:5 JPEG    • pgvector Memory (embeddings + performance scores)
      5-layer tapered half-frame template)    • Versioned `editorial_playbook` rules
                      │                               ▲
                      ▼                               │
[5. HUMAN REVIEW GATE (Telegram Bot)]                 │
    • Delivers finished 4:5 JPEG + caption + source_url + `category`/`region_focus`/`target_variant`
    • Actions: [Approve] | [Edit Headline] | [Reroll] | [Reject + Reason Tag]
    • Logs manual edit diffs & structured rejection reasons ──────────────────┘
                      │
                      ▼
[6. PUBLISH & LEARN]
    • Self-hosted Postiz -> Instagram Standalone Business API (JPEG 4:5)
    • Auto-updates Cloudflare Pages bio-link / future website index
    • Scheduled Insights Harvester (24h / 72h / 7d) -> updates Supabase Virality Score
```

### Technical Constraints to Remember
* **Instagram API:** Use Instagram Business Login (Standalone) via Postiz; feed images must be **JPEG only** (not PNG/WebP) with aspect ratio between `4:5` and `1.91:1`.
* **Instagram Metrics (2026+):** Use `views`, `reach`, `shares`, `saves`, `likes`, and `comments` (do not query deprecated impressions/plays metrics; allow up to 48h lag).
* **OS Split:** Docker stack (`n8n`, `Satori`, `Postiz`, `Cloudflare Tunnel`) runs natively on Ubuntu/Debian Linux via the CLI repo; Windows serves only as the browser/design workstation.

---

## 3. Reproducible Repository & Interactive CLI Deployment Model

To allow instant replication on any new Linux PC or future cloud VPS, the repository uses a **Hybrid Makefile + Modular Bash Script** architecture:
* **`Makefile`** acts as the clean command interface (`make`, `make status`, `make reset`, `make rebirth`).
* **`scripts/*.sh`** hold the interactive prompts, color UI, idempotency checks, and safe `.env` upserts—avoiding Makefile `$$`/backslash escaping fragility while keeping exact NewsDen-style terminal ergonomics.

### Standard Repository Layout
```text
tortuga-demente/
├── Makefile                     # Master CLI entry point (all, tools, wizard, db_push, up, down, status, restart, reset, rebirth)
├── docker-compose.yml           # n8n (Phase 1) + Satori, Postiz, Cloudflare Tunnel (Phases 2–3)
├── .env.example                 # Committed template of required keys (never commit real .env)
├── .gitignore                   # Ignores .env, .state/, and local Docker volumes
├── scripts/
│   ├── lib_ui.sh                # Shared ANSI neon theme (#00FF8C mint, crimson, cyan), masked secret reader, upsert_env()
│   ├── 01_check_and_tools.sh    # Ubuntu/Debian OS guard + idempotent apt check/install (git, curl, docker, docker-compose, jq)
│   ├── 02_accounts_wizard.sh    # Interactive guided onboarding for Supabase, Gemini, Groq, Telegram (auto-skips set keys)
│   ├── 03_supabase_push.sh      # Applies database/*.sql idempotently via ephemeral postgres:16-alpine psql container
│   ├── 04_stack_control.sh      # Boots/stops Docker stack, waits for n8n healthcheck, prints local/LAN URLs
│   └── 99_reset.sh              # Countdown wipe of containers, volumes, .env, and .state/ for clean test re-runs
├── database/
│   ├── 01_extensions.sql        # Enables pgvector
│   ├── 02_articles_schema.sql   # Verified source articles table
│   ├── 03_drafts_schema.sql     # Satire drafts (6-category constraint incl. Espetáculo) + taste logs
│   ├── 04_metrics_schema.sql    # 24h / 72h / 7d Instagram Insights snapshots
│   ├── 05_playbook_schema.sql   # Versioned editorial_playbook table
│   └── 06_seed_playbook_v1.sql  # Seeds Inclusive Lusophone v1 rules (ON CONFLICT DO NOTHING)
├── workflows/                   # Git-tracked n8n exported JSON workflows (re-imported on new machines)
├── satori/                      # Phase 2 Docker microservice (TorTugaCard.jsx + categories.js + fonts + logo PNG)
└── docs/
    ├── pt-satire-architecture.md
    └── brand-identity-notes.md
```

### Idempotency & Reset Rules
* **Per-Step Skipping:** Every script inspects live state before acting—checking `command -v` for tools, non-empty keys in `.env` for accounts/APIs, SQL `IF NOT EXISTS` / `ON CONFLICT DO NOTHING` for Supabase schemas, and `docker ps` for running containers. Already-completed steps print `✓ ... already configured. Skipping...` and move on.
* **Key Lifecycle Targets:**
  * `make` (`all`): Runs OS check -> Tools -> Interactive Account/Key Wizard -> Supabase Schema Push -> Boot Stack.
  * `make wizard`: Re-runs only the interactive account/key wizard (skips keys already set in `.env`).
  * `make db_push`: Re-applies `database/*.sql` safely against Supabase.
  * `make up` / `make down` / `make status` / `make restart`: Standard container lifecycle without touching `.env` or data.
  * `make reset`: Interactive confirmation + `3, 2, 1. Boom...` teardown removing local containers, Docker volumes, `.env`, and `.state/` markers (leaves remote Supabase data untouched unless explicitly wiped).
  * `make rebirth`: Runs `make reset` followed immediately by `make all` for full clean-slate testing.
* **Machine Migration Flow:** On any new Ubuntu/Debian machine (or Version D VPS): `git clone <repo> && cd tortuga-demente && make` (or copy your backed-up `.env` first so `make` skips every manual prompt automatically).

---

## 4. Version Comparison Matrix: Version A vs. Version C vs. Version D

> **Cost Baseline Assumptions (per 1 published post):** ~15 RSS items scored, 2 articles fact-extracted, 1.5 Writers' Room passes (including rerolls/rejections), 1 Critic pass, and 2.5 image generations. Target cadence: **4 posts/week (~18 posts/month)**.

| Dimension | Version A: Zero-Euro Sandbox *(ACTIVE)* | Version C: Smart Splurge (Local Host) | Version D: Hands-Off 24/7 Cloud |
| :--- | :--- | :--- | :--- |
| **Core Objective** | Validate full pipeline mechanics at €0 risk | Maximum comedy & visual quality per euro on owned hardware | Version C quality + 24/7 hands-off uptime without leaving home PC on |
| **Monthly Cost (4 posts/wk)** | **€0.00 / mo** | **€3.25 – €3.60 / mo** | **~€9.25 – €9.60 / mo** |
| **Fixed Infra Cost** | €0/mo (Home Linux PC) | €0/mo (Home Linux PC) | ~€5.99/mo excl. VAT (Hetzner CX23 EU VPS: 2 vCPU, 4 GB RAM, 40 GB SSD, IPv4) |
| **Variable AI Cost / Post** | €0.00 | ~€0.17 – €0.19 / post | ~€0.17 – €0.19 / post |
| **Orchestration & Containers** | Self-hosted `n8n` + `Satori` + `Postiz` + `Cloudflare Tunnel` (Local Linux Docker via `make`) | Identical to Version A (Local Linux Docker via `make`) | Identical Git repo & `make` deployed on Hetzner CX23 (Ubuntu LTS) |
| **Database & Vector Memory** | `Supabase Free` (500 MB DB, 1 GB storage, `pgvector`) | Identical to Version A | Identical to Version A |
| **Utility LLM (Scoring, Fact Sheet, Critic)** | `Gemini API Free Tier` + `Groq Free` (Llama 4 / Qwen3) | `Claude Haiku 5.5` ($0.10 / $0.50 per 1M tokens) | `Claude Haiku 5.5` ($0.10 / $0.50 per 1M tokens) |
| **Comedy LLM (5-Angle Writers' Room + Reflexion)** | `Gemini API Free Tier` / `Groq Free` / OpenRouter `:free` | `Claude Opus 5.5` ($4 / $20 per 1M tokens + prompt caching) | `Claude Opus 5.5` ($4 / $20 per 1M tokens + prompt caching) |
| **Image Generation (2.5 imgs/post)** | `Cloudflare Workers AI Free` (10,000 Neurons/day, no card; `FLUX.2 [dev]` / `FLUX.1 [schnell]`) | `Recraft V4 Styles` ($0.035–$0.04/img) or `Fal.ai FLUX 3 Image` ($0.048/img) | `Recraft V4 Styles` ($0.035–$0.04/img) or `Fal.ai FLUX 3 Image` ($0.048/img) |
| **Optional Brand Style Upgrade** | Prompt-only style guide ($0) | One-time ~$4.30 `FLUX 3 Klein Custom LoRA` ($0.012/img after training) | One-time ~$4.30 `FLUX 3 Klein Custom LoRA` ($0.012/img after training) |
| **Lusophone Satire Quality (`pt-PT` / `pt-BR`)** | Moderate (flatter punchlines, occasional awkward variant mixing or heavy slang; requires more human edits) | Flagship-grade deadpan irony, clean low-slang accessibility, seamless context-aware `pt-PT`/`pt-BR` balance | Identical to Version C |
| **Visual Consistency** | Good for news-style photos; weaker on multi-subject editorial sight gags | Cohesive editorial illustration style / recurring mascot capability | Identical to Version C |
| **Operational Uptime** | Depends on home Linux PC staying awake | Depends on home Linux PC staying awake | 24/7 automated crons, webhooks & Insights collection |
| **Billing / Cash-Flow Model** | No credit card needed | Prepaid API credits (~€10–€15 upfront lasts ~3–4 months at 4 posts/wk) | Monthly VPS invoice + prepaid API credits |
| **Max Posts on €5/mo AI Budget** | Unlimited within daily free quotas | ~26–28 published posts/month (~1/day) | ~26–28 published posts/month (plus €5.99 VPS fixed cost) |

### Explicit Version Deltas (Migration Rules)
* **`A -> C` Delta (Zero Re-Architecture):** Update `.env` / n8n credentials in 3 nodes (Utility LLM -> Haiku 5.5, Comedy LLM -> Opus 5.5, Image Node -> Recraft V4 / FLUX 3). Docker stack, `Makefile`, Supabase tables, Satori template, and Telegram bot stay 100% untouched.
* **`C -> D` Delta (Zero Workflow Changes):** `git clone` repo on Hetzner CX23 VPS, copy `.env`, run `make`, re-point Cloudflare Tunnel. All APIs, Supabase data, and Postiz schedules stay identical.

---

## 5. Self-Learning Architecture (4 Feedback Loops — Active Across A, C, and D)

No model fine-tuning required. All intelligence accrues inside Supabase (`Postgres + pgvector`).

1. **Loop 1 — Trend-Aware, Multi-Region Story Selection:**
   * Embeds incoming headlines to detect multi-outlet consensus (3+ PT outlets within 4 hours for Portugal; major cross-outlet spikes for Brazil/Global/Espetáculo).
   * Cross-references Google Trends PT RSS (primary weight) and Google Trends BR RSS (secondary weight) for active public search spikes.
   * Reads `r/portugal`, `r/CasualPT`, and `r/brasil` strictly for cultural/immigrant mood and relatable everyday topics (mirroring *El Chigüire Bipolar*'s *Gente* section).
   * Hard-blocks tragedies/violent crime before drafting and keeps Brazil at a secondary share of the weekly mix so Portugal stays the anchor.
2. **Loop 2 — Closed-Loop Instagram Performance Scoring:**
   * n8n queries Instagram Insights on a decay curve at **24h, 72h, and 7d** post-publish.
   * Computes a Share-weighted **Satire Virality Score**:
     `Virality_Score = ((5 * Shares) + (3 * Saves) + (2 * Comments) + (1 * Likes)) / Reach * 100`
   * Tags each post with `category` (`Nacionais`, `Política`, `Internacionais`, `Gente`, `Desporto`, `Espetáculo`), `region_focus` (`PT`, `BR`, `PT-Diaspora`, `Global`), `language_variant` (`pt-PT`, `pt-BR`, `neutral-PT`), `comedy_device`, and `visual_style`.
3. **Loop 3 — Dynamic Few-Shot Prompting (`pgvector`):**
   * Before pitching a new story, n8n retrieves from Supabase:
     * **Top-3 Hall of Fame posts** (similar topic & matching `language_variant` + highest Virality Score).
     * **2 Hall of Shame counter-examples** (flopped or rejected posts + failure reason).
   * Injects both dynamically into the Writers' Room prompt so brand voice sharpens continuously across both `pt-PT` and `pt-BR` registers.
4. **Loop 4 — Taste Learning & Sunday Night Reflexion (Human-Locked):**
   * Telegram structured reject buttons: `Sem Piada`, `Calão / Tom Desadequado`, `Demasiado Fake News`, `Tema Mau`.
   * Captures `(AI_Draft -> User_Edited_Headline)` pairs whenever you manually tweak copy.
   * Every Sunday night, a Reflexion agent analyzes weekly hits, flops, rejection tags, edit diffs, and `pt-PT` vs. `pt-BR` / regional engagement balance, proposing **2–3 updates** to the versioned `editorial_playbook`.
   * **Anti-Drift Guardrails:** Playbook edits require manual Telegram **Accept/Discard**; enforce an **80/20 Explore-Exploit split** (80% proven formats, 20% experimental angles).

---

## 6. Comparable Phased Build Roadmap

| Phase & Timeline | Shared Deliverables (All Versions) | Version A Specifics (€0 — ACTIVE) | Version C Specifics (~€3.50/mo) | Version D Specifics (~€9.50/mo) | Exit Gate / Upgrade Trigger |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Phase 1: Reproducible CLI & Grounded Text Sandbox** *(Week 1)* | • Scaffold Git repo with `Makefile` + modular `scripts/` interactive onboarding wizard (`make`, `make reset`, `make rebirth`)<br>• Push idempotent Supabase SQL schemas (`articles`, `drafts` with 6 categories incl. `Espetáculo`, `metrics`, `editorial_playbook`)<br>• Wire PT/Global/BR/Espetáculo RSS + Google Trends PT/BR + Jina Scraper + 3-Agent Writers' Room<br>• Export n8n JSON to `workflows/` & output text drafts to Telegram | Local Ubuntu/Debian Docker (`n8n`) via `make`; Gemini Free + Groq Free for all 3 agents | Same local `make` stack; load prepaid Anthropic credits and route Utility -> Haiku 5.5, Pitch Room -> Opus 5.5 | Provision Hetzner CX23 (Ubuntu + UFW), `git clone` & run `make`; Haiku 5.5 + Opus 5.5 | **Done when:** `make rebirth` rebuilds cleanly AND 10–15 consecutive real news items yield funny, grounded, accessible low-slang headlines |
| **Phase 2: Visual Factory & Taste-Logging UI** *(Week 2)* | • Add `satori/` microservice & `cloudflared` to `docker-compose.yml` + wizard prompts for Cloudflare credentials<br>• Render finalized 5-layer `1080x1350` tapered half-frame JPEG across all 6 categories (`#0001–#9999`)<br>• Add `[Approve]`, `[Edit]`, `[Reroll]`, and 4 structured `[Reject]` Telegram buttons writing to Supabase | Connect Cloudflare Workers AI Free (`FLUX.2 [dev]`) via interactive wizard — zero billing setup | Connect Recraft V4 Styles or Fal.ai FLUX 3 Image; lock in signature editorial illustration style | Identical to Version C running 24/7 on Hetzner VPS | **Done when:** End-to-end visual card looks publication-ready on mobile; **Upgrade `A -> C` trigger:** if free LLM/image quality forces >50% manual rewrites |
| **Phase 3: Auto-Publish & Source-Link Bridge** *(Week 3)* | • Add self-hosted `Postiz` container to `docker-compose.yml` & connect Instagram Business Standalone Login<br>• Wire Telegram `[Approve]` -> Postiz scheduled queue (4 posts/wk)<br>• Deploy free Cloudflare Pages bio-link index pulling `source_url` + post cards from Supabase | Runs locally via `make up`; requires Linux PC awake during scheduled publish windows (or manual trigger) | Same local Linux host; optional ~$4.30 one-time FLUX 3 Klein LoRA training once visual identity is proven | Fully unattended scheduled posting & bio-link syncing 24/7 | **Done when:** First 2 weeks (8 posts) publish cleanly with working bio source links; **Upgrade `C -> D` trigger:** when local PC uptime becomes annoying |
| **Phase 4: Self-Learning Loops Activation** *(Weeks 4–6, after ~20–30 posts)* | • Enable 24h / 72h / 7d Instagram Insights harvester in n8n<br>• Switch Writers' Room from static few-shot examples to `pgvector` Top-3 Hall of Fame + 2 Hall of Shame retrieval (matched by topic & variant)<br>• Enable Sunday Night Reflexion digest (including regional & `pt-PT`/`pt-BR` balance) with Telegram human lock | Reflexion runs on Gemini Free; cron runs whenever Linux PC is active | Reflexion runs on Claude Opus 5.5 (~€0.20–€0.30/mo) for sharper pattern diagnosis | Automated 24h/72h/7d Insights timestamps fire with zero missed intervals | **Done when:** Playbook completes 3 weekly reflexion cycles and Share-weighted Virality Score trends upward |
| **Phase 5: Custom Website Expansion** *(Future / Post-Traction)* | • Build static/SSR site (Astro on Cloudflare Pages, €0 hosting) directly over existing Supabase Postgres tables<br>• Auto-publish full satire articles + original news source citations simultaneously with Instagram cards | Zero backend changes needed | Zero backend changes needed | Zero backend changes needed (optional custom domain ~€10/yr) | Triggered once Instagram audience justifies direct web traffic & SEO |

---

## 7. Project Decisions Status

* [x] **Launch Version Selection:** **Version A (Zero-Euro Sandbox)** active for Phase 1–2 validation, with seamless `.env`-level upgrade path to C/D.
* [x] **Brand Identity:** **A TorTuga Demente** (`@tortugademente`), Bricolage Grotesque + IBM Plex Sans + IBM Plex Mono, `#00FF8C` electric mint primary, 7-expression mascot kit, surfer mascot, and Spider-Verse banners (see `brand-identity-notes.md`).
* [x] **Visual Direction:** 5-layer `1080x1350` Satori JSX/SVG card with compact top-left logo + 2B wordmark, floating shadow-backed headline, single-line category + 4-digit `#0001–#9999` glitch badge, and 65%-opacity tapered backwards-L tribal + Ben-Day half-frame.
* [x] **Category & Regional Mix:** **6 official categories** (`Nacionais`, `Política`, `Internacionais`, `Gente`, `Desporto`, `Espetáculo`) with ~60% Portugal/Diaspora, ~25% Global, ~15% Brazil (Brazil folded into `Internacionais`/topical sections).
* [x] **Deployment Paradigm:** Reproducible Git repository orchestrated by **Makefile + modular Bash interactive wizard** with idempotent step skipping and `make reset` / `make rebirth` clean-slate testing.
* [ ] **Next Milestone:** Initialize the `tortuga-demente` Git repo with the Phase 1 `Makefile`, `scripts/`, `database/*.sql`, and `docker-compose.yml`, run `make` for first live calibration, and export the Phase 1 n8n workflow into `workflows/`.
