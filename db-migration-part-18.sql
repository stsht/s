-- Part 18: Client Print Selection proofing storage metadata (PR #262)
-- Photos are stored as compressed WebP objects in Cloudflare R2 (PROOFING_BUCKET / starshots-proofing);
-- Supabase tracks only filenames, R2 keys, sort order, quota, and client heart selections.

ALTER TABLE public.deliveries
  ADD COLUMN IF NOT EXISTS print_limit INTEGER,
  ADD COLUMN IF NOT EXISTS print_submitted_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS public.print_photos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id UUID NOT NULL REFERENCES public.deliveries(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  selected BOOLEAN NOT NULL DEFAULT FALSE,
  selected_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS print_photos_delivery_sort_idx
  ON public.print_photos (delivery_id, sort_order, filename);

ALTER TABLE public.print_photos ENABLE ROW LEVEL SECURITY;