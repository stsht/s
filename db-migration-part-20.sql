-- Part 20: Professional culling workflow for /cull (ratings, color labels,
-- capture-time sort, EXIF, sharpness hint, thumbnails, 30-day preview expiry).
-- Safe to re-run. Keeps everything private: RLS stays on with 0 policies and
-- the stats view is security_invoker + revoked from anon/authenticated.

ALTER TABLE public.cull_photos
  ALTER COLUMN r2_key DROP NOT NULL;

ALTER TABLE public.cull_photos
  ADD COLUMN IF NOT EXISTS thumb_r2_key TEXT,
  ADD COLUMN IF NOT EXISTS rating SMALLINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS color_label TEXT,
  ADD COLUMN IF NOT EXISTS captured_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS exif JSONB,
  ADD COLUMN IF NOT EXISTS sharpness REAL,
  ADD COLUMN IF NOT EXISTS bytes INTEGER NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cull_photos_rating_check') THEN
    ALTER TABLE public.cull_photos
      ADD CONSTRAINT cull_photos_rating_check CHECK (rating BETWEEN 0 AND 5);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cull_photos_color_label_check') THEN
    ALTER TABLE public.cull_photos
      ADD CONSTRAINT cull_photos_color_label_check
      CHECK (color_label IS NULL OR color_label IN ('red', 'yellow', 'green', 'blue', 'purple'));
  END IF;
END $$;

ALTER TABLE public.cull_sessions
  ADD COLUMN IF NOT EXISTS missing_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS previews_expire_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS previews_cleared_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS cull_sessions_previews_expire_idx
  ON public.cull_sessions (previews_expire_at)
  WHERE previews_expire_at IS NOT NULL;

CREATE OR REPLACE VIEW public.cull_session_stats
WITH (security_invoker = true) AS
SELECT
  session_id,
  COUNT(*)::INTEGER AS total,
  COUNT(*) FILTER (WHERE status = 'picked')::INTEGER AS picked,
  COUNT(*) FILTER (WHERE status = 'rejected')::INTEGER AS rejected,
  COUNT(*) FILTER (WHERE status = 'unflagged')::INTEGER AS unflagged,
  COUNT(*) FILTER (WHERE r2_key IS NOT NULL)::INTEGER AS previews,
  COALESCE(SUM(bytes), 0)::BIGINT AS bytes
FROM public.cull_photos
GROUP BY session_id;

REVOKE ALL ON public.cull_session_stats FROM anon, authenticated;
