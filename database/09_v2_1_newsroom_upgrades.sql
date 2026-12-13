-- ************************************************************************** --
--                                                                            --
--                                                   ▒▓              ▓▒       --
--   09_v2_1_newsroom_upgrades.sql                  ▒▒ ▓▓▓        ▓▓▓ ▒▒      --
--                                                  ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒      --
--   By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█       --
--                                                   ███████░░░░███████       --
--   Created: 2026/12/13 12:01:23 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░      --
--   Updated: 2026/12/13 14:44:46 by Mapache            ▒ ░██  ██░ ▒          --
--                                                         ██████             --
--                                                                            --
-- ************************************************************************** --

-- 1. Upgrade `drafts` for HoF/HoS exclusion, Queue Edit Pause & Per-Platform Errors
ALTER TABLE drafts
  ADD COLUMN IF NOT EXISTS exclude_from_hof BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS exclude_from_hos BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS editing_paused_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS platform_errors JSONB NOT NULL DEFAULT '{}'::JSONB;

-- 2. Dedicated Notifications Log (last 20+ descriptive feedbacks & API errors)
CREATE TABLE IF NOT EXISTS system_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  level TEXT NOT NULL DEFAULT 'info' CHECK (level IN ('info', 'success', 'warning', 'error')),
  source TEXT NOT NULL DEFAULT 'system',
  title TEXT NOT NULL,
  details TEXT,
  draft_id UUID
);

CREATE INDEX IF NOT EXISTS idx_system_notifications_created
  ON system_notifications (created_at DESC);

ALTER TABLE system_notifications ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tortuga_admin_all" ON system_notifications;
CREATE POLICY "tortuga_admin_all" ON system_notifications
  FOR ALL TO authenticated USING (is_tortuga_admin()) WITH CHECK (is_tortuga_admin());

-- 3. Live Production Pipeline Jobs (powers real-time node progress bar)
CREATE TABLE IF NOT EXISTS pipeline_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  job_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'completed', 'failed')),
  current_stage INTEGER NOT NULL DEFAULT 0,
  stages JSONB NOT NULL DEFAULT '[]'::JSONB,
  draft_id UUID,
  summary TEXT,
  error_message TEXT,
  error_details TEXT
);

CREATE INDEX IF NOT EXISTS idx_pipeline_jobs_created
  ON pipeline_jobs (created_at DESC);

ALTER TABLE pipeline_jobs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tortuga_admin_all" ON pipeline_jobs;
CREATE POLICY "tortuga_admin_all" ON pipeline_jobs
  FOR ALL TO authenticated USING (is_tortuga_admin()) WITH CHECK (is_tortuga_admin());

-- 4. Pause & Resume Queue Clock While Editing an Unpublished Queued Post
CREATE OR REPLACE FUNCTION pause_draft_for_edit(p_draft_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_paused TIMESTAMPTZ;
BEGIN
  IF auth.role() = 'authenticated' AND NOT is_tortuga_admin() THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  UPDATE drafts
  SET editing_paused_at = COALESCE(editing_paused_at, NOW())
  WHERE id = p_draft_id
    AND queue_status = 'queued'
    AND approval_status <> 'published'
  RETURNING editing_paused_at INTO v_paused;

  RETURN jsonb_build_object('ok', TRUE, 'editing_paused_at', v_paused);
END;
$$;

REVOKE ALL ON FUNCTION pause_draft_for_edit(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pause_draft_for_edit(UUID) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION resume_draft_after_edit(p_draft_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_new_sched TIMESTAMPTZ;
  v_elapsed INTERVAL;
BEGIN
  IF auth.role() = 'authenticated' AND NOT is_tortuga_admin() THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  SELECT (NOW() - editing_paused_at)
  INTO v_elapsed
  FROM drafts
  WHERE id = p_draft_id AND editing_paused_at IS NOT NULL;

  IF v_elapsed IS NOT NULL THEN
    UPDATE drafts
    SET scheduled_for = COALESCE(scheduled_for, NOW()) + v_elapsed,
        editing_paused_at = NULL
    WHERE id = p_draft_id
    RETURNING scheduled_for INTO v_new_sched;
  ELSE
    SELECT scheduled_for INTO v_new_sched FROM drafts WHERE id = p_draft_id;
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'shifted_seconds', COALESCE(EXTRACT(EPOCH FROM v_elapsed)::INTEGER, 0),
    'scheduled_for', v_new_sched
  );
END;
$$;

REVOKE ALL ON FUNCTION resume_draft_after_edit(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION resume_draft_after_edit(UUID) TO authenticated, service_role;

-- 5. Permanent Delete Draft RPC (Triggered ONLY after Red Confirmation Modal)
CREATE OR REPLACE FUNCTION delete_draft_permanently(p_draft_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  IF auth.role() = 'authenticated' AND NOT is_tortuga_admin() THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  DELETE FROM metrics WHERE draft_id = p_draft_id;
  DELETE FROM drafts WHERE id = p_draft_id;

  RETURN jsonb_build_object('ok', TRUE, 'deleted_id', p_draft_id);
END;
$$;

REVOKE ALL ON FUNCTION delete_draft_permanently(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION delete_draft_permanently(UUID) TO authenticated, service_role;

-- 6. Upgrade `claim_due_queued_post` to Skip Drafts Currently Open in Editing Bay
CREATE OR REPLACE FUNCTION claim_due_queued_post(p_is_live BOOLEAN DEFAULT TRUE)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_state system_state%ROWTYPE;
  v_draft drafts%ROWTYPE;
  v_source_url TEXT;
  v_alloc_ed INTEGER := NULL;
BEGIN
  SELECT * INTO v_state FROM system_state WHERE id = 1 FOR UPDATE;
  IF COALESCE(v_state.is_paused, FALSE) THEN
    RETURN jsonb_build_object('claimed', FALSE, 'reason', 'Pipeline is paused via Kill-Switch');
  END IF;

  -- Never re-queue a stale publishing lock (prevents duplicate posting).
  -- Finalize as 'published' if any platform already succeeded, else cancel for manual review.
  UPDATE drafts
  SET queue_status = CASE
        WHEN ig_media_id IS NOT NULL OR fb_post_id IS NOT NULL OR threads_post_id IS NOT NULL
          OR linkedin_post_id IS NOT NULL OR tiktok_publish_id IS NOT NULL
        THEN 'published'
        ELSE 'cancelled'
      END,
      approval_status = CASE
        WHEN ig_media_id IS NOT NULL OR fb_post_id IS NOT NULL OR threads_post_id IS NOT NULL
          OR linkedin_post_id IS NOT NULL OR tiktok_publish_id IS NOT NULL
        THEN 'published'
        ELSE approval_status
      END,
      published_at = CASE
        WHEN ig_media_id IS NOT NULL OR fb_post_id IS NOT NULL OR threads_post_id IS NOT NULL
          OR linkedin_post_id IS NOT NULL OR tiktok_publish_id IS NOT NULL
        THEN COALESCE(published_at, NOW())
        ELSE published_at
      END,
      publish_error = COALESCE(publish_error, 'Publishing lock timed out (>10m) — check platforms before retrying')
  WHERE queue_status = 'publishing'
    AND updated_at_lock < NOW() - INTERVAL '10 minutes';

  SELECT *
  INTO v_draft
  FROM drafts
  WHERE queue_status = 'queued'
    AND editing_paused_at IS NULL
    AND scheduled_for IS NOT NULL
    AND scheduled_for <= NOW()
  ORDER BY is_manual_priority DESC, scheduled_for ASC, queued_at ASC
  LIMIT 1
  FOR UPDATE SKIP LOCKED;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('claimed', FALSE, 'reason', 'No due posts');
  END IF;

  IF p_is_live THEN
    IF v_draft.edition_number IS NULL THEN
      v_alloc_ed := COALESCE(v_state.next_edition_number, 1);
      UPDATE system_state SET next_edition_number = v_alloc_ed + 1 WHERE id = 1;
    ELSE
      v_alloc_ed := v_draft.edition_number;
    END IF;
  END IF;

  UPDATE drafts
  SET queue_status = 'publishing',
      edition_number = COALESCE(v_alloc_ed, edition_number),
      updated_at_lock = NOW(),
      publish_error = NULL,
      platform_errors = '{}'::JSONB
  WHERE id = v_draft.id
  RETURNING * INTO v_draft;

  SELECT source_url INTO v_source_url FROM articles WHERE id = v_draft.article_id;

  RETURN jsonb_build_object(
    'claimed', TRUE,
    'source_url', v_source_url,
    'public_site_url', COALESCE(NULLIF(v_state.public_site_url, ''), 'https://tortugademente.pages.dev'),
    'meta_system_user_token', v_state.meta_system_user_token,
    'fb_page_id', v_state.fb_page_id,
    'fb_page_access_token', v_state.fb_page_access_token,
    'ig_user_id', v_state.ig_user_id,
    'ig_access_token', v_state.ig_access_token,
    'ig_story_enabled', COALESCE(v_state.ig_story_enabled, TRUE),
    'fb_story_enabled', COALESCE(v_state.fb_story_enabled, TRUE),
    'threads_user_id', v_state.threads_user_id,
    'threads_access_token', v_state.threads_access_token,
    'linkedin_enabled', COALESCE(v_state.linkedin_enabled, FALSE),
    'linkedin_person_urn', v_state.linkedin_person_urn,
    'linkedin_access_token', v_state.linkedin_access_token,
    'tiktok_enabled', COALESCE(v_state.tiktok_enabled, FALSE),
    'tiktok_open_id', v_state.tiktok_open_id,
    'tiktok_access_token', v_state.tiktok_access_token,
    'draft', row_to_json(v_draft)
  );
END;
$$;

-- 7. Upgrade `mark_post_published_v2` (drop any older 16-arg overload first to prevent PostgREST conflicts)
DROP FUNCTION IF EXISTS mark_post_published_v2(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT);
DROP FUNCTION IF EXISTS mark_post_published_v2(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB);

CREATE OR REPLACE FUNCTION mark_post_published_v2(
  p_draft_id UUID,
  p_card_image_url TEXT DEFAULT NULL,
  p_ig_container_id TEXT DEFAULT NULL,
  p_ig_media_id TEXT DEFAULT NULL,
  p_ig_permalink TEXT DEFAULT NULL,
  p_ig_story_id TEXT DEFAULT NULL,
  p_fb_post_id TEXT DEFAULT NULL,
  p_fb_permalink TEXT DEFAULT NULL,
  p_fb_story_id TEXT DEFAULT NULL,
  p_threads_post_id TEXT DEFAULT NULL,
  p_threads_permalink TEXT DEFAULT NULL,
  p_linkedin_post_id TEXT DEFAULT NULL,
  p_linkedin_permalink TEXT DEFAULT NULL,
  p_tiktok_publish_id TEXT DEFAULT NULL,
  p_tiktok_status TEXT DEFAULT NULL,
  p_publish_error TEXT DEFAULT NULL,
  p_platform_errors JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  UPDATE drafts
  SET queue_status = 'published',
      approval_status = 'published',
      published_at = COALESCE(published_at, NOW()),
      card_image_url = COALESCE(NULLIF(p_card_image_url, ''), card_image_url),
      ig_container_id = COALESCE(NULLIF(p_ig_container_id, ''), ig_container_id),
      ig_media_id = COALESCE(NULLIF(p_ig_media_id, ''), ig_media_id),
      ig_permalink = COALESCE(NULLIF(p_ig_permalink, ''), ig_permalink),
      ig_story_id = COALESCE(NULLIF(p_ig_story_id, ''), ig_story_id),
      fb_post_id = COALESCE(NULLIF(p_fb_post_id, ''), fb_post_id),
      fb_permalink = COALESCE(NULLIF(p_fb_permalink, ''), fb_permalink),
      fb_story_id = COALESCE(NULLIF(p_fb_story_id, ''), fb_story_id),
      threads_post_id = COALESCE(NULLIF(p_threads_post_id, ''), threads_post_id),
      threads_permalink = COALESCE(NULLIF(p_threads_permalink, ''), threads_permalink),
      linkedin_post_id = COALESCE(NULLIF(p_linkedin_post_id, ''), linkedin_post_id),
      linkedin_permalink = COALESCE(NULLIF(p_linkedin_permalink, ''), linkedin_permalink),
      tiktok_publish_id = COALESCE(NULLIF(p_tiktok_publish_id, ''), tiktok_publish_id),
      tiktok_status = COALESCE(NULLIF(p_tiktok_status, ''), tiktok_status),
      publish_error = NULLIF(p_publish_error, ''),
      platform_errors = COALESCE(p_platform_errors, '{}'::JSONB)
  WHERE id = p_draft_id;

  RETURN jsonb_build_object('ok', TRUE, 'draft_id', p_draft_id);
END;
$$;

-- 8. Upgrade `match_few_shot_examples`:
--    - Respects manual removal (`exclude_from_hof`, `exclude_from_hos`)
--    - Hall of Shame strictly excludes 'Tema Mau' (only comedy/execution flops)
CREATE OR REPLACE FUNCTION match_few_shot_examples(
  p_embedding vector(1536),
  p_category TEXT DEFAULT NULL,
  p_variant TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_hof JSONB;
  v_hos JSONB;
BEGIN
  SELECT COALESCE(jsonb_agg(row_to_json(t)), '[]'::JSONB)
  INTO v_hof
  FROM (
    SELECT
      edition_number,
      category,
      language_variant,
      COALESCE(NULLIF(edited_headline, ''), ai_headline) AS headline,
      social_caption,
      comedy_device,
      virality_score
    FROM drafts
    WHERE approval_status = 'published'
      AND COALESCE(exclude_from_hof, FALSE) = FALSE
      AND embedding IS NOT NULL
      AND (p_category IS NULL OR category = p_category OR virality_score > 0)
    ORDER BY
      (CASE WHEN category = p_category THEN 0.25 ELSE 0 END)
      + (1 - (embedding <=> p_embedding))
      + LEAST(COALESCE(virality_score, 0) / 100.0, 1.0) DESC
    LIMIT 3
  ) t;

  SELECT COALESCE(jsonb_agg(row_to_json(t)), '[]'::JSONB)
  INTO v_hos
  FROM (
    SELECT
      category,
      ai_headline AS headline,
      rejection_reason,
      virality_score,
      'Execution/comedy angle failed — topic itself is NOT the issue' AS note
    FROM drafts
    WHERE COALESCE(exclude_from_hos, FALSE) = FALSE
      AND (
        (approval_status = 'rejected' AND COALESCE(rejection_reason, '') NOT IN ('', 'Tema Mau'))
        OR (approval_status = 'published' AND virality_score > 0 AND virality_score < 2.0)
      )
    ORDER BY
      CASE WHEN embedding IS NOT NULL THEN (embedding <=> p_embedding) ELSE 1.0 END ASC,
      created_at DESC
    LIMIT 2
  ) t;

  RETURN jsonb_build_object(
    'hall_of_fame', v_hof,
    'hall_of_shame', v_hos
  );
END;
$$;
