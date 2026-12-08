-- ************************************************************************** --
--                                                                            --
--                                                   ▒▓              ▓▒       --
--   01_init_schema.sql                             ▒▒ ▓▓▓        ▓▓▓ ▒▒      --
--                                                  ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒      --
--   By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█       --
--                                                   ███████░░░░███████       --
--   Created: 2026/12/08 11:34:01 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░      --
--   Updated: 2026/12/08 12:31:51 by Mapache            ▒ ░██  ██░ ▒          --
--                                                         ██████             --
--                                                                            --
-- ************************************************************************** --

-- Enable pgvector for Phase 4 Dynamic Few-Shot memory
CREATE EXTENSION IF NOT EXISTS vector;

-- 1. Verified source articles (strict RAG grounding + deduplication)
CREATE TABLE IF NOT EXISTS articles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_url TEXT UNIQUE NOT NULL,
  source_outlet TEXT NOT NULL,
  original_title TEXT NOT NULL,
  scraped_markdown TEXT,
  region_focus TEXT CHECK (region_focus IN ('PT', 'BR', 'PT-Diaspora', 'Global')),
  satire_score INTEGER CHECK (satire_score BETWEEN 1 AND 10),
  safety_passed BOOLEAN DEFAULT TRUE,
  status TEXT DEFAULT 'new' CHECK (status IN ('new', 'selected', 'rejected_safety', 'rejected_low_score', 'drafted')),
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Generated satire drafts & taste-learning logs (6 Official Categories)
CREATE TABLE IF NOT EXISTS drafts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_number SERIAL UNIQUE,
  article_id UUID REFERENCES articles(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('Nacionais', 'Política', 'Internacionais', 'Gente', 'Desporto', 'Espetáculo')),
  region_focus TEXT NOT NULL CHECK (region_focus IN ('PT', 'BR', 'PT-Diaspora', 'Global')),
  language_variant TEXT NOT NULL CHECK (language_variant IN ('pt-PT', 'pt-BR', 'neutral-PT')),
  fact_sheet JSONB NOT NULL,
  pitched_angles JSONB NOT NULL,
  ai_headline TEXT NOT NULL,
  edited_headline TEXT,
  lead_paragraph TEXT NOT NULL,
  ig_caption TEXT NOT NULL,
  comedy_device TEXT,
  critic_status TEXT CHECK (critic_status IN ('PASS', 'REWRITE', 'FAIL')),
  critic_notes TEXT,
  approval_status TEXT DEFAULT 'pending' CHECK (approval_status IN ('pending', 'approved', 'edited_approved', 'rejected', 'published')),
  rejection_reason TEXT CHECK (rejection_reason IN ('Sem Piada', 'Calão / Tom Desadequado', 'Demasiado Fake News', 'Tema Mau')),
  embedding vector(768),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  published_at TIMESTAMPTZ
);

-- 3. Instagram Insights snapshots (ready for Phase 4)
CREATE TABLE IF NOT EXISTS metrics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  draft_id UUID REFERENCES drafts(id) ON DELETE CASCADE,
  window_label TEXT CHECK (window_label IN ('24h', '72h', '7d')),
  views INTEGER DEFAULT 0,
  reach INTEGER DEFAULT 0,
  shares INTEGER DEFAULT 0,
  saves INTEGER DEFAULT 0,
  comments INTEGER DEFAULT 0,
  likes INTEGER DEFAULT 0,
  virality_score NUMERIC(8,2),
  collected_at TIMESTAMPTZ DEFAULT NOW()
);

-- 4. Versioned Editorial Playbook
CREATE TABLE IF NOT EXISTS editorial_playbook (
  version INTEGER PRIMARY KEY,
  is_active BOOLEAN DEFAULT TRUE,
  rules_markdown TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Seed Version 1 of A TorTuga Demente's Playbook (idempotent)
INSERT INTO editorial_playbook (version, is_active, rules_markdown)
VALUES (
  1,
  TRUE,
  $rules$
# A TorTuga Demente — Playbook Editorial v1
- TOM: Jornalismo sério e seco (deadpan) aplicado a conclusões absurdas, ao estilo do El Chigüire Bipolar. Nunca explicar a piada nem usar exclamações forçadas ou emojis no título.
- REGRA ANTI-DESINFORMAÇÃO: Exagerar a ironia ou consequência absurda de factos reais verificados. NUNCA inventar citações reais atribuídas a pessoas reais que pareçam verídicas, nem estatísticas falsas que enganem o leitor.
- LÍNGUA INCLUSIVA LUSÓFONA:
  * Sem proibição de pt-BR, mas evitar calão regional pesado de qualquer lado do Atlântico.
  * Histórias locais de Portugal -> usar pt-PT natural e acessível.
  * Histórias do Brasil ou cultura brasileira -> incentivar pt-BR natural e acessível.
  * Histórias globais -> português limpo, amplamente compreensível em Portugal e no Brasil.
  * Manter consistência dentro do mesmo post (não misturar variantes acidentalmente no mesmo parágrafo).
- CATEGORIAS OFICIAIS (6): Nacionais, Política, Internacionais (inclui Mundo e Brasil), Gente, Desporto, Espetáculo (cinema, TV, música, celebridades, gaming, cultura pop).
- TÍTULO: Máximo 14–16 palavras; ritmo de manchete de jornal real com viragem cómica na segunda metade.
  $rules$
)
ON CONFLICT (version) DO NOTHING;
