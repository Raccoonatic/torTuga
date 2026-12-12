-- ************************************************************************** --
--                                                                            --
--                                                   ▒▓              ▓▒       --
--   08_v2_newsroom_omni_phase4.sql                 ▒▒ ▓▓▓        ▓▓▓ ▒▒      --
--                                                  ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒      --
--   By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█       --
--                                                   ███████░░░░███████       --
--   Created: 2026/12/12 17:40:18 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░      --
--   Updated: 2026/12/12 19:37:37 by Mapache            ▒ ░██  ██░ ▒          --
--                                                         ██████             --
--                                                                            --
-- ************************************************************************** --

CREATE EXTENSION IF NOT EXISTS vector;

-- 1. Strict Admin Allowlist (Only invited emails can enter Control Webapp)
CREATE TABLE IF NOT EXISTS admin_users (
  email TEXT PRIMARY KEY,
  role TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('owner', 'editor')),
  added_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE admin_users ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION is_tortuga_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM admin_users
    WHERE lower(email) = lower(COALESCE(auth.jwt() ->> 'email', ''))
  );
$$;

-- Apply authenticated admin RLS policies across all operational tables
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'articles', 'drafts', 'metrics', 'editorial_playbook',
    'system_state', 'admin_users'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS "tortuga_admin_all" ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY "tortuga_admin_all" ON %I FOR ALL TO authenticated USING (is_tortuga_admin()) WITH CHECK (is_tortuga_admin())',
      tbl
    );
  END LOOP;
END $$;

-- 2. Upgrade `drafts` for Longer Web Copy, Canonical Captions, Omni-Publish & Phase 4
ALTER TABLE drafts
  ADD COLUMN IF NOT EXISTS full_article_body TEXT,
  ADD COLUMN IF NOT EXISTS social_caption TEXT,
  ADD COLUMN IF NOT EXISTS hashtags TEXT[] DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS ai_original_headline TEXT,
  ADD COLUMN IF NOT EXISTS edited_headline_diff JSONB,
  ADD COLUMN IF NOT EXISTS comedy_device TEXT,
  ADD COLUMN IF NOT EXISTS region_focus TEXT DEFAULT 'PT',
  ADD COLUMN IF NOT EXISTS language_variant TEXT DEFAULT 'pt-PT',
  ADD COLUMN IF NOT EXISTS ig_story_id TEXT,
  ADD COLUMN IF NOT EXISTS fb_story_id TEXT,
  ADD COLUMN IF NOT EXISTS linkedin_post_id TEXT,
  ADD COLUMN IF NOT EXISTS linkedin_permalink TEXT,
  ADD COLUMN IF NOT EXISTS tiktok_publish_id TEXT,
  ADD COLUMN IF NOT EXISTS tiktok_status TEXT,
  ADD COLUMN IF NOT EXISTS virality_score DOUBLE PRECISION DEFAULT 0,
  ADD COLUMN IF NOT EXISTS embedding vector(1536);

-- Upgrade legacy 768-dim column from 01_init_schema.sql to 1536-dim for OpenRouter embeddings
ALTER TABLE drafts
  ALTER COLUMN embedding TYPE vector(1536) USING NULL;

-- Backfill original headline & web body for existing unpublished/published drafts
UPDATE drafts
SET ai_original_headline = COALESCE(ai_original_headline, ai_headline),
    full_article_body = COALESCE(full_article_body, lead_paragraph),
    social_caption = COALESCE(social_caption, ig_caption)
WHERE ai_original_headline IS NULL
   OR full_article_body IS NULL
   OR social_caption IS NULL;

-- Track manual headline edit diffs automatically for Phase 4 Reflexion
CREATE OR REPLACE FUNCTION log_headline_edit_diff()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.ai_headline IS DISTINCT FROM OLD.ai_headline AND OLD.ai_headline IS NOT NULL THEN
    NEW.ai_original_headline := COALESCE(OLD.ai_original_headline, OLD.ai_headline);
    NEW.edited_headline_diff := jsonb_build_object(
      'before', NEW.ai_original_headline,
      'after', NEW.ai_headline,
      'edited_at', NOW()
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_drafts_headline_diff ON drafts;
CREATE TRIGGER trg_drafts_headline_diff
  BEFORE UPDATE ON drafts
  FOR EACH ROW
  EXECUTE FUNCTION log_headline_edit_diff();

-- Vector index for Phase 4 Dynamic Few-Shot retrieval
CREATE INDEX IF NOT EXISTS idx_drafts_embedding_cosine
  ON drafts USING ivfflat (embedding vector_cosine_ops) WITH (lists = 20);

-- 3. Upgrade `system_state` for LinkedIn, TikTok, Stories & Public Site URL
ALTER TABLE system_state
  ADD COLUMN IF NOT EXISTS public_site_url TEXT DEFAULT 'https://tortugademente.pages.dev',
  ADD COLUMN IF NOT EXISTS ig_story_enabled BOOLEAN DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS fb_story_enabled BOOLEAN DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS linkedin_enabled BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS linkedin_person_urn TEXT,
  ADD COLUMN IF NOT EXISTS linkedin_access_token TEXT,
  ADD COLUMN IF NOT EXISTS linkedin_token_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS tiktok_enabled BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS tiktok_open_id TEXT,
  ADD COLUMN IF NOT EXISTS tiktok_access_token TEXT,
  ADD COLUMN IF NOT EXISTS tiktok_refresh_token TEXT,
  ADD COLUMN IF NOT EXISTS tiktok_token_expires_at TIMESTAMPTZ;

-- 4. Phase 4 Tables: Playbook Reflexion Proposals & Per-Account Analytics
CREATE TABLE IF NOT EXISTS playbook_proposals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  summary TEXT NOT NULL,
  proposed_rules_markdown TEXT NOT NULL,
  metrics_snapshot JSONB DEFAULT '{}'::JSONB,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'discarded')),
  decided_at TIMESTAMPTZ
);

ALTER TABLE playbook_proposals ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tortuga_admin_all" ON playbook_proposals;
CREATE POLICY "tortuga_admin_all" ON playbook_proposals
  FOR ALL TO authenticated USING (is_tortuga_admin()) WITH CHECK (is_tortuga_admin());

CREATE TABLE IF NOT EXISTS account_metrics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  platform TEXT NOT NULL CHECK (platform IN ('instagram', 'facebook', 'threads', 'linkedin', 'tiktok')),
  captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  followers INTEGER DEFAULT 0,
  reach_30d INTEGER DEFAULT 0,
  views_30d INTEGER DEFAULT 0,
  shares_30d INTEGER DEFAULT 0,
  saves_30d INTEGER DEFAULT 0,
  posts_count INTEGER DEFAULT 0,
  avg_virality_score DOUBLE PRECISION DEFAULT 0,
  extra JSONB DEFAULT '{}'::JSONB
);

CREATE INDEX IF NOT EXISTS idx_account_metrics_platform_time
  ON account_metrics (platform, captured_at DESC);

ALTER TABLE account_metrics ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tortuga_admin_all" ON account_metrics;
CREATE POLICY "tortuga_admin_all" ON account_metrics
  FOR ALL TO authenticated USING (is_tortuga_admin()) WITH CHECK (is_tortuga_admin());

-- Ensure `metrics` supports 24h/72h/7d decay snapshots cleanly
ALTER TABLE metrics
  ADD COLUMN IF NOT EXISTS platform TEXT DEFAULT 'instagram',
  ADD COLUMN IF NOT EXISTS snapshot_window TEXT DEFAULT '24h',
  ADD COLUMN IF NOT EXISTS views INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS reach INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS shares INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS saves INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS comments INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS likes INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS virality_score DOUBLE PRECISION DEFAULT 0;

-- 5. RPC: Live Supabase DB & Storage Usage (Powers Newsroom Ring Charts)
CREATE OR REPLACE FUNCTION get_db_storage_usage()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_db_bytes BIGINT := 0;
  v_storage_bytes BIGINT := 0;
  v_storage_files BIGINT := 0;
  v_counts JSONB;
BEGIN
  IF auth.role() = 'authenticated' AND NOT is_tortuga_admin() THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  v_db_bytes := pg_database_size(current_database());

  BEGIN
    SELECT
      COALESCE(SUM(NULLIF(metadata->>'size', '')::BIGINT), 0),
      COUNT(*)
    INTO v_storage_bytes, v_storage_files
    FROM storage.objects
    WHERE bucket_id = 'cards';
  EXCEPTION WHEN OTHERS THEN
    v_storage_bytes := 0;
    v_storage_files := 0;
  END;

  SELECT jsonb_build_object(
    'pending_drafts', COUNT(*) FILTER (WHERE approval_status = 'pending'),
    'unpublished_backlog', COUNT(*) FILTER (WHERE approval_status IN ('pending', 'approved') AND queue_status IS DISTINCT FROM 'published' AND edition_number IS NULL),
    'queued', COUNT(*) FILTER (WHERE queue_status = 'queued'),
    'published', COUNT(*) FILTER (WHERE approval_status = 'published' AND edition_number IS NOT NULL),
    'rejected', COUNT(*) FILTER (WHERE approval_status = 'rejected')
  )
  INTO v_counts
  FROM drafts;

  RETURN jsonb_build_object(
    'db_used_bytes', v_db_bytes,
    'db_limit_bytes', 524288000,         -- 500 MB Supabase Free
    'storage_used_bytes', v_storage_bytes,
    'storage_limit_bytes', 1073741824,   -- 1 GB Supabase Free
    'storage_file_count', v_storage_files,
    'counts', v_counts
  );
END;
$$;

REVOKE ALL ON FUNCTION get_db_storage_usage() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION get_db_storage_usage() TO authenticated, service_role;

-- 6. RPC: Phase 4 Dynamic Few-Shot Retrieval (Top-3 Hall of Fame + 2 Hall of Shame)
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
      ai_headline AS headline,
      social_caption,
      comedy_device,
      virality_score
    FROM drafts
    WHERE approval_status = 'published'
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
      virality_score
    FROM drafts
    WHERE (approval_status = 'rejected' AND rejection_reason IS NOT NULL)
       OR (approval_status = 'published' AND virality_score > 0 AND virality_score < 2.0)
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

REVOKE ALL ON FUNCTION match_few_shot_examples(vector, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION match_few_shot_examples(vector, TEXT, TEXT) TO authenticated, service_role;

-- 7. RPC: Accept a Sunday Night Reflexion Playbook Proposal (Human Lock)
CREATE OR REPLACE FUNCTION accept_playbook_proposal(p_proposal_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_prop playbook_proposals%ROWTYPE;
  v_next_ver INTEGER;
BEGIN
  IF auth.role() = 'authenticated' AND NOT is_tortuga_admin() THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  SELECT * INTO v_prop FROM playbook_proposals WHERE id = p_proposal_id AND status = 'pending';
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'Proposal not found or already decided');
  END IF;

  SELECT COALESCE(MAX(version), 0) + 1 INTO v_next_ver FROM editorial_playbook;

  UPDATE editorial_playbook SET is_active = FALSE WHERE is_active = TRUE;

  INSERT INTO editorial_playbook (version, is_active, rules_markdown)
  VALUES (v_next_ver, TRUE, v_prop.proposed_rules_markdown);

  UPDATE playbook_proposals
  SET status = 'accepted', decided_at = NOW()
  WHERE id = p_proposal_id;

  RETURN jsonb_build_object('ok', TRUE, 'version', v_next_ver);
END;
$$;

REVOKE ALL ON FUNCTION accept_playbook_proposal(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION accept_playbook_proposal(UUID) TO authenticated, service_role;

-- 8. Upgrade `claim_due_queued_post(p_is_live)` for Omni-Channel Image Publishing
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

  -- Recover orphaned publishing locks older than 10 minutes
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
      publish_error = NULL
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

-- 9. Upgrade `mark_post_published(...)` for IG/FB/Stories/Threads/LinkedIn/TikTok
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
      card_image_url = COALESCE(NULLIF(p_card_image_url, ''), card_image_url),
      ig_container_id = NULLIF(p_ig_container_id, ''),
      ig_media_id = NULLIF(p_ig_media_id, ''),
      ig_permalink = NULLIF(p_ig_permalink, ''),
      ig_story_id = NULLIF(p_ig_story_id, ''),
      fb_post_id = NULLIF(p_fb_post_id, ''),
      fb_permalink = NULLIF(p_fb_permalink, ''),
      fb_story_id = NULLIF(p_fb_story_id, ''),
      threads_post_id = NULLIF(p_threads_post_id, ''),
      threads_permalink = NULLIF(p_threads_permalink, ''),
      linkedin_post_id = NULLIF(p_linkedin_post_id, ''),
      linkedin_permalink = NULLIF(p_linkedin_permalink, ''),
      tiktok_publish_id = NULLIF(p_tiktok_publish_id, ''),
      tiktok_status = NULLIF(p_tiktok_status, ''),
      publish_error = NULLIF(p_publish_error, '')
  WHERE id = p_draft_id;

  RETURN jsonb_build_object('ok', TRUE, 'draft_id', p_draft_id);
END;
$$;

-- 10. Upgrade Public Bio-Link RPC to Return Longer Web Comedy Article + Hashtags
DROP FUNCTION IF EXISTS get_public_bio_posts(INTEGER, TEXT);

CREATE OR REPLACE FUNCTION get_public_bio_posts(
  p_limit INTEGER DEFAULT 50,
  p_category TEXT DEFAULT NULL
)
RETURNS TABLE (
  id UUID,
  edition_number INTEGER,
  category TEXT,
  headline TEXT,
  lead_paragraph TEXT,
  full_article_body TEXT,
  social_caption TEXT,
  hashtags TEXT[],
  card_image_url TEXT,
  published_at TIMESTAMPTZ,
  source_url TEXT,
  source_outlet TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT
    d.id,
    d.edition_number,
    d.category,
    COALESCE(NULLIF(d.edited_headline, ''), d.ai_headline) AS headline,
    d.lead_paragraph,
    COALESCE(NULLIF(d.full_article_body, ''), d.lead_paragraph) AS full_article_body,
    COALESCE(NULLIF(d.social_caption, ''), d.ig_caption) AS social_caption,
    COALESCE(d.hashtags, ARRAY[]::TEXT[]) AS hashtags,
    d.card_image_url,
    d.published_at,
    a.source_url,
    a.source_outlet
  FROM drafts d
  LEFT JOIN articles a ON a.id = d.article_id
  WHERE d.approval_status = 'published'
    AND d.edition_number IS NOT NULL
    AND (p_category IS NULL OR p_category = '' OR d.category = p_category)
  ORDER BY d.edition_number DESC
  LIMIT LEAST(GREATEST(p_limit, 1), 200);
$$;

REVOKE ALL ON FUNCTION get_public_bio_posts(INTEGER, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION get_public_bio_posts(INTEGER, TEXT) TO anon, authenticated, service_role;
