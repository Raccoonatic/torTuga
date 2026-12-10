-- ************************************************************************** --
--                                                                            --
--                                                   ▒▓              ▓▒       --
--   05_phase3_instagram_and_biolink.sql            ▒▒ ▓▓▓        ▓▓▓ ▒▒      --
--                                                  ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒      --
--   By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█       --
--                                                   ███████░░░░███████       --
--   Created: 2026/12/09 14:37:04 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░      --
--   Updated: 2026/12/09 14:37:09 by Mapache            ▒ ░██  ██░ ▒          --
--                                                         ██████             --
--                                                                            --
-- ************************************************************************** --

-- Phase 3: Direct Instagram Publishing, Token Storage, RLS Lock & Public Bio-Link RPC (Idempotent)

-- 1. Add Instagram publishing metadata columns to drafts
ALTER TABLE drafts
  ADD COLUMN IF NOT EXISTS ig_container_id TEXT,
  ADD COLUMN IF NOT EXISTS ig_media_id TEXT,
  ADD COLUMN IF NOT EXISTS ig_permalink TEXT,
  ADD COLUMN IF NOT EXISTS publish_error TEXT;

-- 2. Add auto-refreshable Instagram token fields to system_state
ALTER TABLE system_state
  ADD COLUMN IF NOT EXISTS ig_user_id TEXT,
  ADD COLUMN IF NOT EXISTS ig_access_token TEXT,
  ADD COLUMN IF NOT EXISTS ig_token_refreshed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS ig_token_expires_at TIMESTAMPTZ;

-- 3. Upgrade claim_due_queued_post() to lock as 'publishing' (instead of marking 'published' prematurely)
--    Also recovers any stuck 'publishing' rows older than 10 minutes automatically.
CREATE OR REPLACE FUNCTION claim_due_queued_post()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_state system_state%ROWTYPE;
  v_draft drafts%ROWTYPE;
BEGIN
  SELECT * INTO v_state FROM system_state WHERE id = 1;
  IF COALESCE(v_state.is_paused, FALSE) THEN
    RETURN jsonb_build_object('claimed', FALSE, 'reason', 'Pipeline is paused via Kill-Switch');
  END IF;

  -- Recover orphaned 'publishing' locks older than 10 minutes
  UPDATE drafts
  SET queue_status = 'queued',
      publish_error = COALESCE(publish_error, 'Recovered stale publishing lock')
  WHERE queue_status = 'publishing'
    AND updated_at_lock < NOW() - INTERVAL '10 minutes';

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
  SET queue_status = 'publishing',
      publish_error = NULL
  WHERE id = v_draft.id
  RETURNING * INTO v_draft;

  RETURN jsonb_build_object(
    'claimed', TRUE,
    'ig_user_id', v_state.ig_user_id,
    'ig_access_token', v_state.ig_access_token,
    'draft', row_to_json(v_draft)
  );
END;
$$;

-- Helper column for stale-lock recovery (added cleanly before function use)
ALTER TABLE drafts
  ADD COLUMN IF NOT EXISTS updated_at_lock TIMESTAMPTZ DEFAULT NOW();

-- Re-create claim_due_queued_post to stamp updated_at_lock on claim
CREATE OR REPLACE FUNCTION claim_due_queued_post()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_state system_state%ROWTYPE;
  v_draft drafts%ROWTYPE;
BEGIN
  SELECT * INTO v_state FROM system_state WHERE id = 1;
  IF COALESCE(v_state.is_paused, FALSE) THEN
    RETURN jsonb_build_object('claimed', FALSE, 'reason', 'Pipeline is paused via Kill-Switch');
  END IF;

  UPDATE drafts
  SET queue_status = 'queued',
      publish_error = COALESCE(publish_error, 'Recovered stale publishing lock')
  WHERE queue_status = 'publishing'
    AND updated_at_lock < NOW() - INTERVAL '10 minutes';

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
  SET queue_status = 'publishing',
      updated_at_lock = NOW(),
      publish_error = NULL
  WHERE id = v_draft.id
  RETURNING * INTO v_draft;

  RETURN jsonb_build_object(
    'claimed', TRUE,
    'ig_user_id', v_state.ig_user_id,
    'ig_access_token', v_state.ig_access_token,
    'draft', row_to_json(v_draft)
  );
END;
$$;

-- 4. RPC: Finalize published post with Instagram Media ID & Permalink
CREATE OR REPLACE FUNCTION mark_post_published(
  p_draft_id UUID,
  p_ig_container_id TEXT DEFAULT NULL,
  p_ig_media_id TEXT DEFAULT NULL,
  p_ig_permalink TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  UPDATE drafts
  SET queue_status = 'published',
      approval_status = 'published',
      published_at = NOW(),
      ig_container_id = NULLIF(p_ig_container_id, ''),
      ig_media_id = NULLIF(p_ig_media_id, ''),
      ig_permalink = NULLIF(p_ig_permalink, ''),
      publish_error = NULL
  WHERE id = p_draft_id;

  RETURN jsonb_build_object('ok', TRUE, 'draft_id', p_draft_id);
END;
$$;

-- 5. RPC: Log publish failure & pull out of active loop so it never spam-retries Meta API
CREATE OR REPLACE FUNCTION mark_post_publish_failed(
  p_draft_id UUID,
  p_error TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  UPDATE drafts
  SET queue_status = 'cancelled',
      approval_status = 'approved',
      publish_error = LEFT(COALESCE(p_error, 'Unknown Instagram API error'), 1000)
  WHERE id = p_draft_id;

  RETURN jsonb_build_object('ok', TRUE, 'draft_id', p_draft_id);
END;
$$;

-- 6. Security Lock: Enable RLS on all core tables (service_role bypasses RLS; anon is blocked from raw tables)
ALTER TABLE articles ENABLE ROW LEVEL SECURITY;
ALTER TABLE drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE editorial_playbook ENABLE ROW LEVEL SECURITY;
ALTER TABLE system_state ENABLE ROW LEVEL SECURITY;

-- 7. Safe Public Read-Only RPC for Cloudflare Pages Bio-Link Index
CREATE OR REPLACE FUNCTION get_public_bio_posts(
  p_limit INTEGER DEFAULT 40,
  p_category TEXT DEFAULT NULL
)
RETURNS TABLE (
  edition_number INTEGER,
  category TEXT,
  headline TEXT,
  lead_paragraph TEXT,
  card_image_url TEXT,
  ig_permalink TEXT,
  source_url TEXT,
  source_outlet TEXT,
  published_at TIMESTAMPTZ
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    d.edition_number,
    d.category,
    COALESCE(NULLIF(d.edited_headline, ''), d.ai_headline) AS headline,
    d.lead_paragraph,
    d.card_image_url,
    d.ig_permalink,
    CASE WHEN a.source_url ~* '^https?://' THEN a.source_url ELSE NULL END AS source_url,
    a.source_outlet,
    d.published_at
  FROM drafts d
  LEFT JOIN articles a ON a.id = d.article_id
  WHERE d.approval_status = 'published'
    AND (p_category IS NULL OR p_category = 'ALL' OR d.category = p_category)
  ORDER BY d.published_at DESC NULLS LAST, d.edition_number DESC
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 40), 1), 100);
$$;

REVOKE ALL ON FUNCTION get_public_bio_posts(INTEGER, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION get_public_bio_posts(INTEGER, TEXT) TO anon, authenticated, service_role;
