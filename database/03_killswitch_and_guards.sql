-- ************************************************************************** --
--                                                                            --
--                                                   ▒▓              ▓▒       --
--   03_killswitch_and_guards.sql                   ▒▒ ▓▓▓        ▓▓▓ ▒▒      --
--                                                  ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒      --
--   By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█       --
--                                                   ███████░░░░███████       --
--   Created: 2026/12/09 12:13:39 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░      --
--   Updated: 2026/12/09 12:20:34 by Mapache            ▒ ░██  ██░ ▒          --
--                                                         ██████             --
--                                                                            --
-- ************************************************************************** --

-- Phase 2.1: Remote Kill-Switch, Daily Circuit Breaker & Concurrency Guards (Idempotent)

CREATE TABLE IF NOT EXISTS system_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  is_paused BOOLEAN NOT NULL DEFAULT FALSE,
  paused_reason TEXT,
  counter_date DATE NOT NULL DEFAULT (NOW() AT TIME ZONE 'Europe/Lisbon')::date,
  daily_posts_count INTEGER NOT NULL DEFAULT 0,
  daily_rerolls_count INTEGER NOT NULL DEFAULT 0,
  max_daily_posts INTEGER NOT NULL DEFAULT 6,
  max_daily_rerolls INTEGER NOT NULL DEFAULT 6,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Seed singleton row (id = 1)
INSERT INTO system_state (id, is_paused, max_daily_posts, max_daily_rerolls)
VALUES (1, FALSE, 6, 6)
ON CONFLICT (id) DO NOTHING;

-- Atomic RPC helper to check kill-switch, auto-reset daily counters at Lisbon midnight,
-- enforce hard daily caps, and increment counters inside a row-locked transaction.
CREATE OR REPLACE FUNCTION check_and_increment_quota(p_kind TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_today DATE := (NOW() AT TIME ZONE 'Europe/Lisbon')::date;
  v_state system_state%ROWTYPE;
BEGIN
  SELECT * INTO v_state FROM system_state WHERE id = 1 FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO system_state (id, is_paused, counter_date)
    VALUES (1, FALSE, v_today)
    RETURNING * INTO v_state;
  END IF;

  IF v_state.counter_date < v_today THEN
    UPDATE system_state
    SET counter_date = v_today,
        daily_posts_count = 0,
        daily_rerolls_count = 0,
        updated_at = NOW()
    WHERE id = 1
    RETURNING * INTO v_state;
  END IF;

  IF v_state.is_paused THEN
    RETURN jsonb_build_object(
      'allowed', FALSE,
      'reason', COALESCE(v_state.paused_reason, 'Pipeline paused via Kill-Switch'),
      'auto_tripped', FALSE,
      'daily_posts', v_state.daily_posts_count,
      'max_posts', v_state.max_daily_posts,
      'daily_rerolls', v_state.daily_rerolls_count,
      'max_rerolls', v_state.max_daily_rerolls
    );
  END IF;

  IF p_kind = 'post' THEN
    IF v_state.daily_posts_count >= v_state.max_daily_posts THEN
      UPDATE system_state
      SET is_paused = TRUE,
          paused_reason = format('Auto-shutoff: daily post cap reached (%s/%s)', v_state.daily_posts_count, v_state.max_daily_posts),
          updated_at = NOW()
      WHERE id = 1;

      RETURN jsonb_build_object(
        'allowed', FALSE,
        'reason', format('Auto-shutoff: daily post cap reached (%s/%s)', v_state.daily_posts_count, v_state.max_daily_posts),
        'auto_tripped', TRUE,
        'daily_posts', v_state.daily_posts_count,
        'max_posts', v_state.max_daily_posts,
        'daily_rerolls', v_state.daily_rerolls_count,
        'max_rerolls', v_state.max_daily_rerolls
      );
    END IF;

    UPDATE system_state
    SET daily_posts_count = daily_posts_count + 1,
        updated_at = NOW()
    WHERE id = 1
    RETURNING * INTO v_state;

  ELSIF p_kind = 'reroll' THEN
    IF v_state.daily_rerolls_count >= v_state.max_daily_rerolls THEN
      UPDATE system_state
      SET is_paused = TRUE,
          paused_reason = format('Auto-shutoff: daily reroll cap reached (%s/%s)', v_state.daily_rerolls_count, v_state.max_daily_rerolls),
          updated_at = NOW()
      WHERE id = 1;

      RETURN jsonb_build_object(
        'allowed', FALSE,
        'reason', format('Auto-shutoff: daily reroll cap reached (%s/%s)', v_state.daily_rerolls_count, v_state.max_daily_rerolls),
        'auto_tripped', TRUE,
        'daily_posts', v_state.daily_posts_count,
        'max_posts', v_state.max_daily_posts,
        'daily_rerolls', v_state.daily_rerolls_count,
        'max_rerolls', v_state.max_daily_rerolls
      );
    END IF;

    UPDATE system_state
    SET daily_rerolls_count = daily_rerolls_count + 1,
        updated_at = NOW()
    WHERE id = 1
    RETURNING * INTO v_state;
  END IF;

  RETURN jsonb_build_object(
    'allowed', TRUE,
    'reason', 'OK',
    'auto_tripped', FALSE,
    'daily_posts', v_state.daily_posts_count,
    'max_posts', v_state.max_daily_posts,
    'daily_rerolls', v_state.daily_rerolls_count,
    'max_rerolls', v_state.max_daily_rerolls
  );
END;
$$;
