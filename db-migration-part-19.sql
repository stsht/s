-- Part 19: Admin-only photo culling workspace (/cull) (PR #272)
-- Compressed WebP previews are stored in Cloudflare R2 (PROOFING_BUCKET / starshots-proofing)
-- under prefix `cull/<session_id>/...`; Supabase tracks event sessions, resume bookmark,
-- filenames, R2 keys, and pick/reject status. Strictly private (RLS enabled, 0 public policies).

CREATE TABLE IF NOT EXISTS public.cull_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  delivery_id UUID REFERENCES public.deliveries(id) ON DELETE SET NULL,
  last_filename TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS cull_sessions_updated_idx
  ON public.cull_sessions (updated_at DESC);

CREATE TABLE IF NOT EXISTS public.cull_photos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.cull_sessions(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'unflagged' CHECK (status IN ('unflagged', 'picked', 'rejected')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS cull_photos_session_sort_idx
  ON public.cull_photos (session_id, sort_order, filename);

CREATE UNIQUE INDEX IF NOT EXISTS cull_photos_session_filename_uniq
  ON public.cull_photos (session_id, lower(filename));

ALTER TABLE public.cull_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cull_photos ENABLE ROW LEVEL SECURITY;