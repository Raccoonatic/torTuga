-- ************************************************************************** --
--                                                                            --
--                                                   ▒▓              ▓▒       --
--   06_phase3_meta_triplatform.sql                 ▒▒ ▓▓▓        ▓▓▓ ▒▒      --
--                                                  ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒      --
--   By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█       --
--                                                   ███████░░░░███████       --
--   Created: 2026/12/09 23:49:29 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░      --
--   Updated: 2026/12/09 23:53:59 by Mapache            ▒ ░██  ██░ ▒          --
--                                                         ██████             --
--                                                                            --
-- ************************************************************************** --

-- Phase 3.1: Tri-Platform Meta Publishing (Instagram + Facebook Page + Threads) (Idempotent)

-- 1. Track Facebook & Threads post IDs/permalinks on drafts
ALTER TABLE drafts
  ADD COLUMN IF NOT EXISTS fb_post_id TEXT,
  ADD COLUMN IF NOT EXISTS fb_permalink TEXT,
  ADD COLUMN IF NOT EXISTS threads_post_id TEXT,
  ADD COLUMN IF NOT EXISTS threads_permalink TEXT;

-- 2. Store never-expiring Meta System User / Page tokens & 60-day Threads token in system_state
ALTER TABLE system_state
  ADD COLUMN IF NOT EXISTS meta_system_user_token TEXT,
  ADD COLUMN IF NOT EXISTS fb_page_id TEXT,
  ADD COLUMN IF NOT EXISTS fb_page_access_token TEXT,
  ADD COLUMN IF NOT EXISTS threads_user_id TEXT,
  ADD COLUMN IF NOT EXISTS threads_access_token TEXT,
  ADD COLUMN IF NOT EXISTS threads_token_refreshed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS threads_token_expires_at TIMESTAMPTZ;

-- 3. Upgrade claim_due_queued_post() to return all 3 platform credentials + original article source_url
CREATE OR REPLACE FUNCTION claim_due_queued_post()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_state system_state%ROWTYPE;
  v_draft drafts%ROWTYPE;
  v_source_url TEXT;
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

-- 4. Upgrade mark_post_published() to store IG, Facebook, and Threads IDs/permalinks together
DROP FUNCTION IF EXISTS mark_post_published(UUID, TEXT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION mark_post_published(
  p_draft_id UUID,
  p_ig_container_id TEXT DEFAULT NULL,
  p_ig_media_id TEXT DEFAULT NULL,
  p_ig_permalink TEXT DEFAULT NULL,
  p_fb_post_id TEXT DEFAULT NULL,
  p_fb_permalink TEXT DEFAULT NULL,
  p_threads_post_id TEXT DEFAULT NULL,
  p_threads_permalink TEXT DEFAULT NULL,
  p_publish_error TEXT DEFAULT NULL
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
      fb_post_id = NULLIF(p_fb_post_id, ''),
      fb_permalink = NULLIF(p_fb_permalink, ''),
      threads_post_id = NULLIF(p_threads_post_id, ''),
      threads_permalink = NULLIF(p_threads_permalink, ''),
      publish_error = NULLIF(p_publish_error, '')
  WHERE id = p_draft_id;

  RETURN jsonb_build_object('ok', TRUE, 'draft_id', p_draft_id);
END;
$$;
