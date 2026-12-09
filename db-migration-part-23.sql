-- Part 23: Editorial Cover Photo & Sneak Peek highlights (Step 2),
-- Family/Guest share metadata prep (Step 3), and Supabase Security Advisor hardening.
-- Highlight images are stored in Cloudflare R2 (PROOFING_BUCKET) under isolated prefix
-- `highlights/<delivery_id>/...` so /api/cull-cleanup never touches them.
-- Safe to re-run. Strictly private (RLS enabled, 0 public policies).

CREATE TABLE IF NOT EXISTS public.delivery_highlights (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id UUID NOT NULL REFERENCES public.deliveries(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'peek' CHECK (role IN ('cover', 'peek')),
  r2_key TEXT NOT NULL,
  filename TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  width INTEGER,
  height INTEGER,
  bytes INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS delivery_highlights_delivery_sort_idx
  ON public.delivery_highlights (delivery_id, sort_order, created_at);

CREATE UNIQUE INDEX IF NOT EXISTS delivery_highlights_one_cover_uidx
  ON public.delivery_highlights (delivery_id)
  WHERE role = 'cover';

ALTER TABLE public.delivery_highlights ENABLE ROW LEVEL SECURITY;

-- Step 3 prep: opt-in Family / Guest read-only share code on deliveries
ALTER TABLE public.deliveries
  ADD COLUMN IF NOT EXISTS guest_code TEXT,
  ADD COLUMN IF NOT EXISTS guest_enabled BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS deliveries_guest_code_uidx
  ON public.deliveries (guest_code)
  WHERE guest_code IS NOT NULL;

-- Security Advisor hardening:
-- 1. Prevent direct anon/authenticated RPC calls to SECURITY DEFINER trigger function
REVOKE ALL ON FUNCTION public.confirm_pending_payment_proofs() FROM PUBLIC, anon, authenticated;

-- 2. Lock mutable search_path on timestamp trigger functions
ALTER FUNCTION public.set_updated_at() SET search_path = '';
ALTER FUNCTION public.update_invoices_updated_at() SET search_path = '';
ALTER FUNCTION public.set_current_timestamp_updated_at() SET search_path = '';

-- 3. Add covering index for cull_sessions.delivery_id foreign key
CREATE INDEX IF NOT EXISTS cull_sessions_delivery_id_idx
  ON public.cull_sessions (delivery_id);
