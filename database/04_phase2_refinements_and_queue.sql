-- ************************************************************************** --
--                                                                            --
--                                                   ▒▓              ▓▒       --
--   04_phase2_refinements_and_queue.sql            ▒▒ ▓▓▓        ▓▓▓ ▒▒      --
--                                                  ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒      --
--   By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█       --
--                                                   ███████░░░░███████       --
--   Created: 2026/12/09 13:19:27 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░      --
--   Updated: 2026/12/09 13:20:44 by Mapache            ▒ ░██  ██░ ▒          --
--                                                         ██████             --
--                                                                            --
-- ************************************************************************** --

-- Phase 2.2: English Infra Labels, Comedy-First Playbook v2, 10/day Cap,
-- Manual Priority Prompts & Even-Hour Publishing Queue (Idempotent)

-- 1. Raise daily generation cap to 10 (keep rerolls at 6) + bare /create state flag
ALTER TABLE system_state
  ALTER COLUMN max_daily_posts SET DEFAULT 10;

ALTER TABLE system_state
  ADD COLUMN IF NOT EXISTS awaiting_manual_prompt BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE system_state
SET max_daily_posts = 10,
    max_daily_rerolls = 6,
    updated_at = NOW()
WHERE id = 1;

-- 2. Accept English rejection reasons alongside legacy values
ALTER TABLE drafts DROP CONSTRAINT IF EXISTS drafts_rejection_reason_check;
ALTER TABLE drafts ADD CONSTRAINT drafts_rejection_reason_check
  CHECK (rejection_reason IN (
    'Not Funny',
    'Bad Topic',
    'Sem Piada',
    'Tema Mau',
    'Calão / Tom Desadequado',
    'Demasiado Fake News'
  ));

-- 3. Add Publishing Queue & Manual Priority columns to drafts
ALTER TABLE drafts
  ADD COLUMN IF NOT EXISTS is_manual_priority BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS queue_status TEXT CHECK (queue_status IN ('queued', 'publishing', 'published', 'cancelled')),
  ADD COLUMN IF NOT EXISTS queued_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS scheduled_for TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_drafts_publish_queue
  ON drafts (queue_status, is_manual_priority DESC, queued_at ASC)
  WHERE queue_status = 'queued';

-- 4. Upgrade Editorial Playbook to v2 (Comedy-first, eased veracity strictness)
UPDATE editorial_playbook SET is_active = FALSE WHERE version < 2;

INSERT INTO editorial_playbook (version, is_active, rules_markdown)
VALUES (
  2,
  TRUE,
  $rules$
# A TorTuga Demente — Playbook Editorial v2
- COMÉDIA ACIMA DE TUDO: Jornalismo sério e seco (deadpan) aplicado a conclusões absurdas, ao estilo do El Chigüire Bipolar. O foco é fazer rir — exagera sem medo, inventa situações cómicas óbvias e nunca expliques a piada.
- SEM EMOJIS OU EXCLAMAÇÕES NO TÍTULO: Manchetes secas, máximo 14–16 palavras, ritmo de jornal real com viragem absurda.
- LÍNGUA INCLUSIVA LUSÓFONA:
  * Sem proibição de pt-BR; evita calão regional pesado de qualquer lado do Atlântico.
  * Histórias locais de Portugal -> pt-PT natural e acessível.
  * Histórias do Brasil ou cultura brasileira -> pt-BR natural e acessível.
  * Histórias globais -> português limpo e amplamente compreensível em PT e BR.
  * Mantém consistência dentro do mesmo post.
- CATEGORIAS OFICIAIS (6): Nacionais, Política, Internacionais (inclui Mundo e Brasil), Gente, Desporto, Espetáculo.
  $rules$
)
ON CONFLICT (version) DO UPDATE
SET is_active = TRUE,
    rules_markdown = EXCLUDED.rules_markdown;

-- 5. Helper: Next even hour strictly after p_after in Europe/Lisbon timezone
CREATE OR REPLACE FUNCTION next_even_hour_lisbon(p_after TIMESTAMPTZ)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_local TIMESTAMP := p_after AT TIME ZONE 'Europe/Lisbon';
  v_hour INTEGER := EXTRACT(HOUR FROM v_local)::int;
  v_add_hours INTEGER := CASE WHEN (v_hour % 2) = 0 THEN 2 ELSE 1 END;
BEGIN
  RETURN (date_trunc('hour', v_local) + make_interval(hours => v_add_hours)) AT TIME ZONE 'Europe/Lisbon';
END;
$$;

-- 6. RPC: Approve/Edit-Approve & Enqueue with 5-min empty-queue fast-track,
--    even-hour Lisbon cadence, and chronological manual-priority stacking
CREATE OR REPLACE FUNCTION enqueue_draft_for_publishing(
  p_draft_id UUID,
  p_approval_status TEXT DEFAULT 'approved',
  p_edited_headline TEXT DEFAULT NULL,
  p_card_image_url TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_now TIMESTAMPTZ := NOW();
  v_prev_count INTEGER;
  v_existing_first TIMESTAMPTZ;
  v_slot TIMESTAMPTZ;
  v_idx INTEGER := 0;
  v_rec RECORD;
  v_target_pos INTEGER := 1;
  v_target_time TIMESTAMPTZ;
  v_target_prio BOOLEAN := FALSE;
  v_target_edition INTEGER := 1;
BEGIN
  -- Serialize queue re-indexing cleanly
  PERFORM 1 FROM system_state WHERE id = 1 FOR UPDATE;

  SELECT COUNT(*), MIN(scheduled_for)
  INTO v_prev_count, v_existing_first
  FROM drafts
  WHERE queue_status = 'queued' AND id <> p_draft_id;

  -- Mark target draft approved & queued
  UPDATE drafts
  SET approval_status = p_approval_status,
      edited_headline = COALESCE(p_edited_headline, edited_headline),
      card_image_url = COALESCE(p_card_image_url, card_image_url),
      queue_status = 'queued',
      queued_at = COALESCE(queued_at, v_now)
  WHERE id = p_draft_id
  RETURNING is_manual_priority, edition_number
  INTO v_target_prio, v_target_edition;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'Draft not found');
  END IF;

  -- Recompute schedule across all queued items in strict priority order:
  -- Manual inputs pile at top chronologically, followed by automated posts chronologically.
  FOR v_rec IN
    SELECT id
    FROM drafts
    WHERE queue_status = 'queued'
    ORDER BY is_manual_priority DESC, queued_at ASC, created_at ASC
  LOOP
    v_idx := v_idx + 1;
    IF v_idx = 1 THEN
      IF v_prev_count = 0 THEN
        -- Queue was empty: dispatch first post 5 minutes after entering
        v_slot := v_now + INTERVAL '5 minutes';
      ELSE
        -- Preserve the current front slot (clamped so it never falls in the past)
        v_slot := GREATEST(COALESCE(v_existing_first, v_now + INTERVAL '5 minutes'), v_now + INTERVAL '1 minute');
      END IF;
    ELSE
      -- Every subsequent post lands on the next even Lisbon hour (every 2 hours)
      v_slot := next_even_hour_lisbon(v_slot);
    END IF;

    UPDATE drafts
    SET scheduled_for = v_slot
    WHERE id = v_rec.id;

    IF v_rec.id = p_draft_id THEN
      v_target_pos := v_idx;
      v_target_time := v_slot;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'draft_id', p_draft_id,
    'edition_number', v_target_edition,
    'is_manual_priority', v_target_prio,
    'queue_position', v_target_pos,
    'queue_length', v_idx,
    'scheduled_for', v_target_time,
    'scheduled_lisbon_str', to_char(v_target_time AT TIME ZONE 'Europe/Lisbon', 'DD Mon HH24:MI') || ' Lisbon'
  );
END;
$$;

-- 7. RPC: Claim the single next due post from the publishing queue (respects /stop kill-switch)
CREATE OR REPLACE FUNCTION claim_due_queued_post()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_paused BOOLEAN := FALSE;
  v_draft drafts%ROWTYPE;
BEGIN
  SELECT is_paused INTO v_paused FROM system_state WHERE id = 1;
  IF COALESCE(v_paused, FALSE) THEN
    RETURN jsonb_build_object('claimed', FALSE, 'reason', 'Pipeline is paused via Kill-Switch');
  END IF;

  SELECT *
  INTO v_draft
  FROM drafts
  WHERE queue_status = 'queued'
    AND scheduled_for IS NOT NULL
    AND scheduled_for <= NOW()
  ORDER BY is_manual_priority DESC, scheduled_for ASC, queued_at ASC
  LIMIT 1
  FOR UPDATE SKIP LOCKED;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('claimed', FALSE, 'reason', 'No due posts');
  END IF;

  UPDATE drafts
  SET queue_status = 'published',
      approval_status = 'published',
      published_at = NOW()
  WHERE id = v_draft.id
  RETURNING * INTO v_draft;

  RETURN jsonb_build_object(
    'claimed', TRUE,
    'draft', row_to_json(v_draft)
  );
END;
$$;
