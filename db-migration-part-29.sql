-- db-migration-part-29.sql
-- Security Audit PR 3: Trigger hardening, default privilege revocation,
-- explicit deliveries.type column, expression index for delivery_id lookup,
-- duplicate index/trigger cleanup, and focal range constraint.
-- Idempotent and safe to run on live Supabase (starshots-links).

-- 1. Harden trigger functions: remove unnecessary SECURITY DEFINER & lock search_path = ''
CREATE OR REPLACE FUNCTION public.preserve_payment_proof_uploaded_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  NEW.uploaded_at := OLD.uploaded_at;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.preserve_payment_proof_uploaded_at() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'confirm_pending_payment_proofs'
  ) THEN
    ALTER FUNCTION public.confirm_pending_payment_proofs() SET search_path = '';
  END IF;
END
$$;

-- 2. Prevent future tables/sequences in public from inheriting anon/authenticated privileges
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;

-- 3. Explicit delivery audience column (replaces fragile empty-title vendor heuristic)
ALTER TABLE public.deliveries
  ADD COLUMN IF NOT EXISTS type text NOT NULL DEFAULT 'client'
  CHECK (type IN ('client', 'vendor'));

UPDATE public.deliveries d
SET type = 'vendor'
WHERE d.type = 'client'
  AND (
    trim(coalesce(d.title, '')) = ''
    OR EXISTS (
      SELECT 1 FROM public.invoices i
      WHERE (
        i.invoice_data->>'delivery_id' = d.id::text
        OR (d.event_key IS NOT NULL AND i.event_key = d.event_key)
      )
      AND lower(coalesce(i.invoice_data->>'invoiceType', '')) = 'vendor'
    )
  );

-- 4. Performance & data-integrity hygiene
CREATE INDEX IF NOT EXISTS invoices_delivery_id_expr_idx
  ON public.invoices ((invoice_data->>'delivery_id'))
  WHERE (invoice_data ? 'delivery_id');

DROP INDEX IF EXISTS public.deliveries_short_code_idx;
DROP TRIGGER IF EXISTS trg_update_invoices_updated_at ON public.invoices;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'delivery_highlights' AND column_name = 'focal_x'
  ) THEN
    ALTER TABLE public.delivery_highlights
      DROP CONSTRAINT IF EXISTS delivery_highlights_focal_range_chk,
      ADD CONSTRAINT delivery_highlights_focal_range_chk
        CHECK (focal_x BETWEEN 0 AND 100 AND focal_y BETWEEN 0 AND 100);
  END IF;
END
$$;

-- Optional follow-up AFTER PR #405 Worker deploy is live (verified missing_hash = 0 & has_plaintext_password = 0):
-- ALTER TABLE public.deliveries DROP COLUMN IF EXISTS password;
