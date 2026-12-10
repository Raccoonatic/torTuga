-- ************************************************************************** --
--                                                                            --
--                                                   ▒▓              ▓▒       --
--   07_published_only_editions.sql                 ▒▒ ▓▓▓        ▓▓▓ ▒▒      --
--                                                  ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒      --
--   By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█       --
--                                                   ███████░░░░███████       --
--   Created: 2026/12/10 00:05:51 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░      --
--   Updated: 2026/12/10 00:06:27 by Mapache            ▒ ░██  ██░ ▒          --
--                                                         ██████             --
--                                                                            --
-- ************************************************************************** --

-- Phase 3.2: Published-Only Edition Numbering (Reset Counter to #0001) (Idempotent)

-- 1. Stop drafts from consuming edition numbers on INSERT
ALTER TABLE drafts ALTER COLUMN edition_number DROP DEFAULT;
ALTER TABLE drafts ALTER COLUMN edition_number DROP NOT NULL;
DROP SEQUENCE IF EXISTS drafts_edition_number_seq;

-- 2. Reset all existing test/draft rows cleanly so your first live post is #0001
UPDATE drafts SET edition_number = NULL;

-- 3. Track the next published edition number in system_state (reset to 1)
ALTER TABLE system_state
  ADD COLUMN IF NOT EXISTS next_edition_number INTEGER NOT NULL DEFAULT 1;

UPDATE system_state
SET next_edition_number = 1,
    updated_at = NOW()
WHERE id = 1;

-- 4. Upgrade claim_due_queued_post() to allocate edition_number ONLY on live publishes
DROP FUNCTION IF EXISTS claim_due_queued_post();

CREATE OR REPLACE FUNCTION claim_due_queued_post(
  p_is_live BOOLEAN DEFAULT TRUE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_state system_state%ROWTYPE;
  v_draft drafts%ROWTYPE;
  v_source_url TEXT;
  v_alloc_edition INTEGER;
BEGIN
  SELECT * INTO v_state FROM system_state WHERE id = 1 FOR UPDATE;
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

  -- Allocate the next sequential edition number ONLY for real live publishes
  v_alloc_edition := v_draft.edition_number;
  IF COALESCE(p_is_live, TRUE) AND v_alloc_edition IS NULL THEN
    v_alloc_edition := COALESCE(v_state.next_edition_number, 1);
    UPDATE system_state
    SET next_edition_number = v_alloc_edition + 1,
        updated_at = NOW()
    WHERE id = 1;
  END IF;

  UPDATE drafts
  SET queue_status = 'publishing',
      edition_number = v_alloc_edition,
      updated_at_lock = NOW(),
      publish_error = NULL
  WHERE id = v_draft.id
  RETURNING * INTO v_draft;

  SELECT source_url INTO v_source_url FROM articles WHERE id = v_draft.article_id;

  RETURN jsonb_build_object(
    'claimed', TRUE,
    'source_url', v_source_url,
    'meta_system_user_token', v_state.meta_system_user_token,
    'fb_page_id', v_state.fb_page_id,
    'fb_page_access_token', v_state.fb_page_access_token,
    'ig_user_id', v_state.ig_user_id,
    'ig_access_token', v_state.ig_access_token,
    'threads_user_id', v_state.threads_user_id,
    'threads_access_token', v_state.threads_access_token,
    'draft', row_to_json(v_draft)
  );
END;
$$;

-- 5. Upgrade mark_post_published() to save the final #0001-stamped card_image_url
DROP FUNCTION IF EXISTS mark_post_published(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION mark_post_published(
  p_draft_id UUID,
  p_ig_container_id TEXT DEFAULT NULL,
  p_ig_media_id TEXT DEFAULT NULL,
  p_ig_permalink TEXT DEFAULT NULL,
  p_fb_post_id TEXT DEFAULT NULL,
  p_fb_permalink TEXT DEFAULT NULL,
  p_threads_post_id TEXT DEFAULT NULL,
  p_threads_permalink TEXT DEFAULT NULL,
  p_publish_error TEXT DEFAULT NULL,
  p_card_image_url TEXT DEFAULT NULL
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
      card_image_url = COALESCE(NULLIF(p_card_image_url, ''), card_image_url),
      ig_container_id = NULLIF(p_ig_container_id, ''),
      ig_media_id = NULLIF(p_ig_media_id, ''),
      ig_permalink = NULLIF(p_ig_permalink, ''),
      fb_post_id = NULLIF(p_fb_post_id, ''),
      fb_permalink = NULLIF(p_fb_permalink, ''),
      threads_post_id = NULLIF(p_threads_post_id, ''),
      threads_permalink = NULLIF(p_threads_permalink, ''),
      publish_error = NULLIF(p_publish_error, '')
  WHERE id = p_draft_id;

  RETURN jsonb_build_object('ok', TRUE, 'draft_id', p_draft_id);
END;
$$;

-- 6. Upgrade mark_post_publish_failed() to roll back an unused edition number on total failure
CREATE OR REPLACE FUNCTION mark_post_publish_failed(
  p_draft_id UUID,
  p_error TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_draft_ed INTEGER;
  v_next_ed INTEGER;
BEGIN
  SELECT next_edition_number INTO v_next_ed FROM system_state WHERE id = 1 FOR UPDATE;
  SELECT edition_number INTO v_draft_ed FROM drafts WHERE id = p_draft_id;

  IF v_draft_ed IS NOT NULL AND v_draft_ed = (v_next_ed - 1) THEN
    UPDATE system_state
    SET next_edition_number = v_draft_ed,
        updated_at = NOW()
    WHERE id = 1;
  END IF;

  UPDATE drafts
  SET queue_status = 'cancelled',
      approval_status = 'approved',
      edition_number = NULL,
      publish_error = LEFT(COALESCE(p_error, 'Unknown Meta API error'), 1000)
  WHERE id = p_draft_id;

  RETURN jsonb_build_object('ok', TRUE, 'draft_id', p_draft_id);
END;
$$;

-- 7. Keep Bio-Link public index restricted strictly to real numbered published editions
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
    AND d.edition_number IS NOT NULL
    AND (p_category IS NULL OR p_category = 'ALL' OR d.category = p_category)
  ORDER BY d.edition_number DESC
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 40), 1), 100);
$$;

REVOKE ALL ON FUNCTION get_public_bio_posts(INTEGER, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION get_public_bio_posts(INTEGER, TEXT) TO anon, authenticated, service_role;
