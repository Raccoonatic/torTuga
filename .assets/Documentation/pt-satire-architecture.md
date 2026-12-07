<!-- ********************************************************************** -->
<!--                                                                        -->
<!--                                                 ▒▓              ▓▒     -->
<!-- pt-satire-architecture.md                      ▒▒ ▓▓▓        ▓▓▓ ▒▒    -->
<!--                                                ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒    -->
<!-- By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█     -->
<!--                                                 ███████░░░░███████     -->
<!-- Created: 2026/12/06 16:13:53 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░    -->
<!-- Updated: 2026/12/06 16:27:00 by Mapache            ▒ ░██  ██░ ▒        -->
<!--                                                       ██████           -->
<!--                                                                        -->
<!-- ********************************************************************** -->

---
document_type: project_architecture_and_roadmap
project_codename: PT-Satire-Newsroom
inspiration: El Chigüire Bipolar (satirical, deadpan, humor-first, real-news-grounded)
region: Portugal (primary spotlight: local PT news, PT-impacting & immigrant/diaspora stories), Brazil (secondary spotlight: major BR news), and Global (worldwide viral/major news)
language: Inclusive Lusophone Portuguese (balanced pt-PT & pt-BR adapted to story context; minimal regional slang)
primary_channel: Instagram (4:5 JPEG news cards, 1080x1350)
future_channel: Custom Website (powered by the same central database)
target_cadence: 4 published posts/week (~17-18 posts/month)
versions_documented:
  - A (Zero-Euro Sandbox)
  - C (Smart Splurge - Local Linux Host)
  - D (Hands-Off 24/7 Cloud VPS)
active_version: TBD
last_updated: 2026-12-06
---

# PT Satire Newsroom — Architecture & Comparable Roadmap (Versions A, C, D)

> **Usage Note for AI Collaborators:** Treat this document as the single source of truth for the system's architecture, version differences, learning loops, and build phases. All three versions (A, C, D) share the **exact same pipeline logic, database schema, and learning architecture**. Upgrading `A -> C` swaps only AI API providers; upgrading `C -> D` moves only the Docker host from a local Linux PC to a cloud VPS.

---

## 1. Non-Negotiable Core Principles

1. **Humor First, Zero Disinformation (Strict RAG Grounding):** Every satire piece must originate from a verified article scraped from trusted Portuguese, Brazilian, or global news outlets. The AI exaggerates real facts for comedic effect; it must never invent fake quotes, fabricated statistics, or believable misinformation.
2. **Mandatory Source Attribution:** Every generated record stores its original `source_url` and outlet name. Because Instagram captions do not support clickable URLs, captions cite the outlet and direct readers to an auto-updating bio-link index page (backed by Supabase) listing every satirical post alongside its real news source.
3. **Inclusive Lusophone Voice (Balanced `pt-PT` & `pt-BR`, Minimal Slang):** No hard ban on Brazilian Portuguese. To appeal to the widest possible audience—both across Portugal (including its large immigrant and Brazilian communities) and Portuguese speakers worldwide—default to clean, widely understood Portuguese with **minimal heavy regional slang** from either side of the Atlantic. Maintain a balanced voice that adapts to the story: lean naturally toward `pt-PT` for Portugal-local stories, actively encourage `pt-BR` when covering Brazil-focused or Brazilian-culture stories, and use clean, broadly accessible Portuguese for global topics. Keep register consistent *within* any individual post unless mixing is an intentional cultural gag.
4. **Tiered Geographic Scope (Portugal First, Brazil Included, Global Reach):** Portugal remains the primary editorial spotlight (local news, Portugal-impacting events, and everyday/immigrant life in Portugal). Major Brazilian news is included as a deliberate secondary tier (less frequent than Portugal, prioritized when stories have broad cultural/global punch), alongside major global news.
5. **Separation of Concerns (Never Let Image AI Draw Layouts):** Image models generate only raw satirical artwork/photos. A deterministic HTML/JSX compositor (Satori) overlays the logo, category badge, and Portuguese headline (preserving `ç, ã, õ` accents) into a compliant **1080x1350 (4:5) JPEG**.
6. **Human-in-the-Loop Gate:** The system stages finished drafts to Telegram; nothing publishes without manual approval.
7. **Database-First Design:** Every post, source link, draft, rejection reason, manual edit, and engagement snapshot is stored in Supabase (`Postgres + pgvector`) so the future website connects directly with zero data migration.

---

## 2. Universal System Architecture (Shared by Versions A, C, and D)

```text
[1. SIGNAL LAYER]
    Primary PT RSS (RTP, Expresso, Renascença, Notícias ao Minuto, Jornal de Negócios)
    + Secondary BR RSS (G1, Folha de S.Paulo / UOL, BBC News Brasil) + Global RSS (Reuters/BBC)
    + Google Trends PT RSS (geo=PT, primary) & Google Trends BR RSS (geo=BR, secondary weight)
    + Google News PT/BR RSS + r/portugal, r/CasualPT & r/brasil RSS (cultural/diaspora mood radar only)
                                      │
                                      ▼
[2. GATE 1: TREND, REGION & SAFETY SCORER (Utility LLM)]
    • Deduplicates & clusters stories appearing across 2+ outlets + Trends spikes
    • Applies editorial weighting (Portugal primary > Global major > Brazil secondary)
    • Scrapes full verified article body (grounding context)
    • Hard-blocks tragedies, deaths, and violent crime
    • Scores "Satire Potential" (1–10), tags `region_focus` (PT/BR/Global) & selects `target_variant` (`pt-PT`/`pt-BR`/`neutral-PT`)
                                      │
                                      ▼
[3. GATE 2: 3-AGENT WRITERS' ROOM] ◄── Dynamic Few-Shot Context (Supabase pgvector)
    1. Fact Extractor (Utility LLM): Grounded JSON Fact Sheet + verified source_url
    2. Pitch Room (Comedy LLM): Generates 5 distinct comedy angles in the selected `target_variant` (low slang, broad appeal)
    3. Tone, Inclusivity & Misinfo Critic (Utility LLM): Filters excessive regional slang, unintended mid-post variant mixing, weak puns, or fake-news ambiguity
                                      │
                      ┌───────────────┴───────────────┐
                      ▼                               ▼
[4a. VISUAL FACTORY]                      [4b. CENTRAL BRAIN (Supabase)]
    • Editorial Image API (raw visual)        • Postgres CMS (headline, body, source_url, tags, variant)
    • Satori Microservice (JSX -> 4:5 JPEG    • pgvector Memory (embeddings + performance scores)
      with logo, category tag, headline)      • Versioned `editorial_playbook` rules
                      │                               ▲
                      ▼                               │
[5. HUMAN REVIEW GATE (Telegram Bot)]                 │
    • Delivers finished 4:5 JPEG + caption + source_url + `region_focus`/`target_variant` tag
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
* **OS Split:** Docker stack (`n8n`, `Satori`, `Postiz`, `Cloudflare Tunnel`) runs natively on Linux; Windows serves only as the browser/design workstation.

---

## 3. Version Comparison Matrix: Version A vs. Version C vs. Version D

> **Cost Baseline Assumptions (per 1 published post):** ~15 RSS items scored, 2 articles fact-extracted, 1.5 Writers' Room passes (including rerolls/rejections), 1 Critic pass, and 2.5 image generations. Target cadence: **4 posts/week (~18 posts/month)**.

| Dimension | Version A: Zero-Euro Sandbox | Version C: Smart Splurge (Local Host) | Version D: Hands-Off 24/7 Cloud |
| :--- | :--- | :--- | :--- |
| **Core Objective** | Validate full pipeline mechanics at €0 risk | Maximum comedy & visual quality per euro on owned hardware | Version C quality + 24/7 hands-off uptime without leaving home PC on |
| **Monthly Cost (4 posts/wk)** | **€0.00 / mo** | **€3.25 – €3.60 / mo** | **~€9.25 – €9.60 / mo** |
| **Fixed Infra Cost** | €0/mo (Home Linux PC) | €0/mo (Home Linux PC) | ~€5.99/mo excl. VAT (Hetzner CX23 EU VPS: 2 vCPU, 4 GB RAM, 40 GB SSD, IPv4) |
| **Variable AI Cost / Post** | €0.00 | ~€0.17 – €0.19 / post | ~€0.17 – €0.19 / post |
| **Orchestration & Containers** | Self-hosted `n8n` + `Satori` + `Postiz` + `Cloudflare Tunnel` (Local Linux Docker) | Identical to Version A (Local Linux Docker) | Identical Docker Compose stack deployed on Hetzner CX23 (Ubuntu LTS) |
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
* **`A -> C` Delta (Zero Re-Architecture):** Swap API credentials and model IDs inside 3 n8n nodes (Utility LLM -> Haiku 5.5, Comedy LLM -> Opus 5.5, Image Node -> Recraft V4 / FLUX 3). Docker stack, Supabase tables, Satori template, and Telegram bot stay 100% untouched.
* **`C -> D` Delta (Zero Workflow Changes):** Export n8n workflows + copy `docker-compose.yml` and `.env` onto Hetzner CX23 VPS; re-point Cloudflare Tunnel. All APIs, Supabase data, and Postiz schedules stay identical.

---

## 4. Self-Learning Architecture (4 Feedback Loops — Active Across A, C, and D)

No model fine-tuning required. All intelligence accrues inside Supabase (`Postgres + pgvector`).

1. **Loop 1 — Trend-Aware, Multi-Region Story Selection:**
   * Embeds incoming headlines to detect multi-outlet consensus (3+ PT outlets within 4 hours for Portugal; major cross-outlet spikes for Brazil/Global).
   * Cross-references Google Trends PT RSS (primary weight) and Google Trends BR RSS (secondary weight) for active public search spikes.
   * Reads `r/portugal`, `r/CasualPT`, and `r/brasil` strictly for cultural/immigrant mood and relatable everyday topics (mirroring *El Chigüire Bipolar*'s *Gente* section).
   * Hard-blocks tragedies/violent crime before drafting and keeps Brazil at a secondary share of the weekly mix so Portugal stays the anchor.
2. **Loop 2 — Closed-Loop Instagram Performance Scoring:**
   * n8n queries Instagram Insights on a decay curve at **24h, 72h, and 7d** post-publish.
   * Computes a Share-weighted **Satire Virality Score**:
     `Virality_Score = ((5 * Shares) + (3 * Saves) + (2 * Comments) + (1 * Likes)) / Reach * 100`
   * Tags each post with `category` (Política, Nacionais, Brasil, Internacionais, Gente, Desporto), `region_focus` (`PT`, `BR`, `PT-Diaspora`, `Global`), `language_variant` (`pt-PT`, `pt-BR`, `neutral-PT`), `comedy_device`, and `visual_style`.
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

## 5. Comparable Phased Build Roadmap

| Phase & Timeline | Shared Deliverables (All Versions) | Version A Specifics (€0) | Version C Specifics (~€3.50/mo) | Version D Specifics (~€9.50/mo) | Exit Gate / Upgrade Trigger |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Phase 1: Foundation & Grounded Text Sandbox** *(Week 1)* | • Define brand identity, categories & Inclusive Lusophone editorial bible (`pt-PT`/`pt-BR` balance, low-slang policy, regional weighting)<br>• Create Supabase schema (`articles`, `drafts`, `metrics`, `editorial_playbook`)<br>• Wire 6–8 PT/Global RSS + 2–3 secondary BR RSS + Google Trends PT/BR + Scraper + 3-Agent Writers' Room<br>• Output text-only drafts to Telegram | Run Docker Compose (`n8n` + `Cloudflare Tunnel`) on local Linux PC; use Gemini Free + Groq Free for all 3 agents | Same local Linux Docker setup; load prepaid Anthropic credits and route Utility -> Haiku 5.5, Pitch Room -> Opus 5.5 | Provision Hetzner CX23 (Ubuntu + Docker + UFW + Cloudflare Tunnel) on Day 1; use Haiku 5.5 + Opus 5.5 | **Done when:** 10–15 consecutive real PT/BR/Global news items yield genuinely funny, grounded, accessible low-slang headlines with natural variant selection |
| **Phase 2: Visual Factory & Taste-Logging UI** *(Week 2)* | • Build `1080x1350` Satori JSX news-card template (logo, category pill, headline, 4:5 JPEG output)<br>• Wire Image Gen -> Satori -> Telegram approval card (showing `region_focus` & `language_variant`)<br>• Add `[Approve]`, `[Edit]`, `[Reroll]`, and 4 structured `[Reject]` buttons writing to Supabase | Connect Cloudflare Workers AI Free (`FLUX.2 [dev]`) — zero billing setup | Connect Recraft V4 Styles or Fal.ai FLUX 3 Image; lock in signature editorial illustration style | Identical to Version C running 24/7 on Hetzner VPS | **Done when:** End-to-end visual card looks publication-ready on mobile; **Upgrade `A -> C` trigger:** if free LLM/image quality forces >50% manual rewrites |
| **Phase 3: Auto-Publish & Source-Link Bridge** *(Week 3)* | • Add self-hosted `Postiz` container & connect Instagram Business Standalone Login<br>• Wire Telegram `[Approve]` -> Postiz scheduled queue (4 posts/wk)<br>• Deploy free Cloudflare Pages bio-link index pulling `source_url` + post cards from Supabase | Runs locally; requires Linux PC awake during scheduled publish windows (or manual trigger) | Same local Linux host; optional ~$4.30 one-time FLUX 3 Klein LoRA training once visual identity is proven | Fully unattended scheduled posting & bio-link syncing 24/7 | **Done when:** First 2 weeks (8 posts) publish cleanly with working bio source links; **Upgrade `C -> D` trigger:** when local PC uptime becomes annoying |
| **Phase 4: Self-Learning Loops Activation** *(Weeks 4–6, after ~20–30 posts)* | • Enable 24h / 72h / 7d Instagram Insights harvester in n8n<br>• Switch Writers' Room from static few-shot examples to `pgvector` Top-3 Hall of Fame + 2 Hall of Shame retrieval (matched by topic & variant)<br>• Enable Sunday Night Reflexion digest (including regional & `pt-PT`/`pt-BR` balance) with Telegram human lock | Reflexion runs on Gemini Free; cron runs whenever Linux PC is active | Reflexion runs on Claude Opus 5.5 (~€0.20–€0.30/mo) for sharper pattern diagnosis | Automated 24h/72h/7d Insights timestamps fire with zero missed intervals | **Done when:** Playbook completes 3 weekly reflexion cycles and Share-weighted Virality Score trends upward |
| **Phase 5: Custom Website Expansion** *(Future / Post-Traction)* | • Build static/SSR site (Astro on Cloudflare Pages, €0 hosting) directly over existing Supabase Postgres tables<br>• Auto-publish full satire articles + original news source citations simultaneously with Instagram cards | Zero backend changes needed | Zero backend changes needed | Zero backend changes needed (optional custom domain ~€10/yr) | Triggered once Instagram audience justifies direct web traffic & SEO |

---

## 6. Open Decisions Pending Before Phase 1 Build

* [ ] **Launch Version Selection:** Start in Version A (Week 1 test) then switch to C, or launch directly on C or D?
* [ ] **Visual Direction:** Editorial satirical cartoons/illustrations (potentially with a recurring mascot) vs. deadpan "real newspaper" photo thumbnails with news-desk overlay?
* [ ] **Brand Identity:** Publication name, Lusophone slogan, logo concept, and color palette.
* [ ] **Category & Regional Mix:** Confirm active sections (e.g., `Nacionais`, `Política`, `Brasil`, `Internacionais`, `Gente`, `Desporto`) and target geographic split (e.g., ~60% Portugal/Diaspora, ~25% Global, ~15% Brazil).
