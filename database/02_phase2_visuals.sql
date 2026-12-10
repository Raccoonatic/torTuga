-- ************************************************************************** --
--                                                                            --
--                                                   ▒▓              ▓▒       --
--   02_phase2_visuals.sql                          ▒▒ ▓▓▓        ▓▓▓ ▒▒      --
--                                                  ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒      --
--   By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█       --
--                                                   ███████░░░░███████       --
--   Created: 2026/12/09 00:02:13 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░      --
--   Updated: 2026/12/09 00:02:37 by Mapache            ▒ ░██  ██░ ▒          --
--                                                         ██████             --
--                                                                            --
-- ************************************************************************** --

-- Phase 2: Visual Factory & Interactive Telegram Approval Migration (Idempotent)

-- 1. Add visual & Telegram callback tracking columns to drafts
ALTER TABLE drafts
  ADD COLUMN IF NOT EXISTS image_prompt TEXT,
  ADD COLUMN IF NOT EXISTS card_image_url TEXT,
  ADD COLUMN IF NOT EXISTS telegram_message_id BIGINT;

-- 2. Extend approval_status to support Telegram [Edit] and [Reroll] states
ALTER TABLE drafts DROP CONSTRAINT IF EXISTS drafts_approval_status_check;
ALTER TABLE drafts ADD CONSTRAINT drafts_approval_status_check
  CHECK (approval_status IN (
    'pending',
    'editing',
    'rerolled',
    'approved',
    'edited_approved',
    'rejected',
    'published'
  ));

-- 3. Speed up Telegram callback & publishing queue lookups
CREATE INDEX IF NOT EXISTS idx_drafts_telegram_message_id
  ON drafts (telegram_message_id)
  WHERE telegram_message_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_drafts_approval_status
  ON drafts (approval_status, created_at DESC);

-- 4. Provision public Supabase Storage bucket for rendered 1080x1350 JPEG cards
INSERT INTO storage.buckets (id, name, public)
VALUES ('cards', 'cards', TRUE)
ON CONFLICT (id) DO NOTHING;
