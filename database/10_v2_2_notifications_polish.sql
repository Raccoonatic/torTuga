-- ************************************************************************** --
--                                                                            --
--                                                   ▒▓              ▓▒       --
--   10_v2_2_notifications_polish.sql               ▒▒ ▓▓▓        ▓▓▓ ▒▒      --
--                                                  ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒      --
--   By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█       --
--                                                   ███████░░░░███████       --
--   Created: 2026/12/13 15:47:49 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░      --
--   Updated: 2026/12/13 15:48:27 by Mapache            ▒ ░██  ██░ ▒          --
--                                                         ██████             --
--                                                                            --
-- ************************************************************************** --

-- 1. Track read (unseen badge) and dismissed state on notifications
ALTER TABLE system_notifications
  ADD COLUMN IF NOT EXISTS is_read BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS is_dismissed BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_system_notifications_active
  ON system_notifications (is_dismissed, created_at DESC);

-- 2. Upgrade `claim_due_queued_post` so stale publishing locks (>10m) are both
--    safely finalized (never re-queued) AND logged directly into system_notifications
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

  -- Recover any stale publishing lock (>10m) without re-queuing, and log a descriptive error notification
  WITH stale AS (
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
      AND updated_at_lock < NOW() - INTERVAL '10 minutes'
    RETURNING id,
              edition_number,
              COALESCE(NULLIF(edited_headline, ''), ai_headline) AS headline,
              queue_status,
              ig_media_id, fb_post_id, threads_post_id, linkedin_post_id, tiktok_publish_id
  )
  INSERT INTO system_notifications (level, source, title, details, draft_id)
  SELECT
    'error',
    'omni_publisher',
    'Publish timed out (>10m) on '
      || COALESCE('ed. #' || LPAD(edition_number::TEXT, 4, '0'), 'queued post')
      || ' — moved to ' || queue_status,
    'Headline: ' || COALESCE(headline, '(untitled)') || E'\n'
      || 'Cause: The publisher stopped responding (e.g., n8n task runner crash or timeout) before finalizing.' || E'\n'
      || 'Protection: Moved to "' || queue_status || '" so it will NOT auto-post duplicates.' || E'\n'
      || 'Platforms confirmed before crash: '
      || COALESCE(NULLIF(CONCAT_WS(', ',
           CASE WHEN ig_media_id IS NOT NULL THEN 'IG Feed' END,
           CASE WHEN fb_post_id IS NOT NULL THEN 'FB Feed' END,
           CASE WHEN threads_post_id IS NOT NULL THEN 'Threads' END,
           CASE WHEN linkedin_post_id IS NOT NULL THEN 'LinkedIn' END,
           CASE WHEN tiktok_publish_id IS NOT NULL THEN 'TikTok' END
         ), ''), 'None recorded (check platforms manually or retry individual pills)'),
    id
  FROM stale;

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
