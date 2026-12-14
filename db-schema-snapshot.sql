-- StarShots (`stsht/s`) — Consolidated Live Schema Snapshot
-- Captured from live Supabase project `starshots-links` after `db-migration-part-26.sql`.
--
-- Scope: 11 active StarShots operational tables, constraints, indexes, trigger
-- functions, triggers, and Row Level Security (RLS enabled with 0 public policies;
-- all database reads/writes flow through `_worker.js` using the server secret key).
--
-- Notes:
--   - Historical `db-migration-part-*.sql` files are retained as an audit trail.
--   - Standalone `/mlbb` (`mlbb_accounts`) and unused legacy `short_links` are
--     intentionally excluded from this core operational snapshot.

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;

-- ============================================================================
-- 1. Tables
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text,
  name text NOT NULL,
  contact text,
  normalized_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  vault_code text,
  vault_enabled boolean NOT NULL DEFAULT false,
  vault_passcode_hash text,
  vault_version integer NOT NULL DEFAULT 1,
  vault_updated_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL DEFAULT 'Ms.'::text,
  client_name text NOT NULL,
  folder_name text NOT NULL,
  base_slug text NOT NULL,
  delivery_year integer NOT NULL,
  delivery_month integer NOT NULL,
  generated_text_whatsapp text,
  generated_text_instagram text,
  created_at timestamptz NOT NULL DEFAULT now(),
  password text,
  short_code text,
  password_hash text,
  password_salt text,
  client_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  event_date text,
  event_key text,
  delivery_done boolean NOT NULL DEFAULT false,
  session_id text,
  print_limit integer,
  print_submitted_at timestamptz,
  guest_code text,
  guest_enabled boolean NOT NULL DEFAULT false,
  password_version integer NOT NULL DEFAULT 1,
  password_set_by_client boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS public.delivery_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id uuid NOT NULL REFERENCES public.deliveries(id) ON DELETE CASCADE,
  service text NOT NULL,
  original_url text NOT NULL,
  slug text,
  short_path text,
  created_at timestamptz NOT NULL DEFAULT now(),
  link_done boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS public.delivery_access_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id uuid REFERENCES public.deliveries(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  service text,
  ip_address text,
  country text,
  city text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.delivery_highlights (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id uuid NOT NULL REFERENCES public.deliveries(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'peek'::text CHECK (role = ANY (ARRAY['cover'::text, 'peek'::text])),
  r2_key text NOT NULL,
  filename text NOT NULL DEFAULT ''::text,
  sort_order integer NOT NULL DEFAULT 0,
  width integer,
  height integer,
  bytes integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_title text DEFAULT 'Ms.'::text,
  client_name text NOT NULL,
  client_contact text,
  invoice_date text,
  event_date text,
  event_time text,
  venue text,
  status text NOT NULL DEFAULT 'invoice'::text,
  grand_total bigint DEFAULT 0,
  deposit_amount bigint DEFAULT 0,
  paid_amount bigint DEFAULT 0,
  balance_due bigint DEFAULT 0,
  invoice_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  client_id uuid,
  event_key text
);

CREATE TABLE IF NOT EXISTS public.invoice_packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  price bigint NOT NULL DEFAULT 0,
  note text NOT NULL DEFAULT ''::text,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.payment_proofs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
  delivery_id uuid REFERENCES public.deliveries(id) ON DELETE SET NULL,
  client_id uuid,
  event_key text,
  event_date text,
  image_path text NOT NULL,
  original_filename text,
  mime_type text,
  status text NOT NULL DEFAULT 'pending'::text,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  notes text,
  reported_payment_date date,
  reported_payment_time time without time zone,
  reported_timezone_offset_minutes smallint,
  payment_date date,
  payment_time time without time zone,
  linked_payment_id text
);

CREATE TABLE IF NOT EXISTS public.print_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id uuid NOT NULL REFERENCES public.deliveries(id) ON DELETE CASCADE,
  filename text NOT NULL,
  r2_key text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  selected boolean NOT NULL DEFAULT false,
  selected_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.cull_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  delivery_id uuid REFERENCES public.deliveries(id) ON DELETE SET NULL,
  last_filename text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  missing_count integer NOT NULL DEFAULT 0,
  previews_expire_at timestamptz,
  previews_cleared_at timestamptz,
  client_id uuid REFERENCES public.clients(id) ON DELETE SET NULL,
  invoice_id uuid REFERENCES public.invoices(id) ON DELETE SET NULL,
  event_key text,
  booking_session_id text
);

CREATE TABLE IF NOT EXISTS public.cull_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.cull_sessions(id) ON DELETE CASCADE,
  filename text NOT NULL,
  r2_key text,
  sort_order integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'unflagged'::text CHECK (status = ANY (ARRAY['unflagged'::text, 'picked'::text, 'rejected'::text])),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  thumb_r2_key text,
  rating smallint NOT NULL DEFAULT 0 CHECK (rating >= 0 AND rating <= 5),
  color_label text CHECK (color_label IS NULL OR color_label = ANY (ARRAY['red'::text, 'yellow'::text, 'green'::text, 'blue'::text, 'purple'::text])),
  captured_at timestamptz,
  exif jsonb,
  sharpness real,
  bytes integer NOT NULL DEFAULT 0,
  edit_settings jsonb
);

-- ============================================================================
-- 2. Indexes
-- ============================================================================

-- clients
CREATE INDEX IF NOT EXISTS clients_normalized_name_idx ON public.clients USING btree (normalized_name);
CREATE UNIQUE INDEX IF NOT EXISTS clients_vault_code_unique_idx ON public.clients USING btree (vault_code) WHERE (vault_code IS NOT NULL);

-- deliveries
CREATE INDEX IF NOT EXISTS deliveries_base_slug_idx ON public.deliveries USING btree (base_slug);
CREATE INDEX IF NOT EXISTS deliveries_client_id_idx ON public.deliveries USING btree (client_id);
CREATE INDEX IF NOT EXISTS deliveries_client_name_idx ON public.deliveries USING gin (client_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS deliveries_created_at_idx ON public.deliveries USING btree (created_at DESC);
CREATE INDEX IF NOT EXISTS deliveries_delivery_done_idx ON public.deliveries USING btree (delivery_done);
CREATE INDEX IF NOT EXISTS deliveries_event_date_idx ON public.deliveries USING btree (event_date);
CREATE INDEX IF NOT EXISTS deliveries_event_key_idx ON public.deliveries USING btree (event_key);
CREATE INDEX IF NOT EXISTS deliveries_event_key_session_id_idx ON public.deliveries USING btree (event_key, session_id) WHERE (event_key IS NOT NULL);
CREATE INDEX IF NOT EXISTS deliveries_folder_name_idx ON public.deliveries USING gin (folder_name gin_trgm_ops);
CREATE UNIQUE INDEX IF NOT EXISTS deliveries_guest_code_uidx ON public.deliveries USING btree (guest_code) WHERE (guest_code IS NOT NULL);
CREATE INDEX IF NOT EXISTS deliveries_month_idx ON public.deliveries USING btree (delivery_month);
CREATE INDEX IF NOT EXISTS deliveries_session_id_idx ON public.deliveries USING btree (session_id) WHERE (session_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS deliveries_short_code_idx ON public.deliveries USING btree (short_code) WHERE ((short_code IS NOT NULL) AND (short_code <> ''::text));
CREATE UNIQUE INDEX IF NOT EXISTS deliveries_short_code_uidx ON public.deliveries USING btree (short_code) WHERE ((short_code IS NOT NULL) AND (short_code <> ''::text));
CREATE INDEX IF NOT EXISTS deliveries_year_idx ON public.deliveries USING btree (delivery_year);

-- delivery_links
CREATE INDEX IF NOT EXISTS delivery_links_delivery_id_idx ON public.delivery_links USING btree (delivery_id);
CREATE INDEX IF NOT EXISTS delivery_links_link_done_idx ON public.delivery_links USING btree (link_done);
CREATE INDEX IF NOT EXISTS delivery_links_service_idx ON public.delivery_links USING btree (service);
CREATE UNIQUE INDEX IF NOT EXISTS delivery_links_service_slug_uidx ON public.delivery_links USING btree (service, slug) WHERE (slug IS NOT NULL);
CREATE INDEX IF NOT EXISTS delivery_links_slug_idx ON public.delivery_links USING btree (slug);

-- delivery_access_logs
CREATE INDEX IF NOT EXISTS delivery_access_logs_created_at_idx ON public.delivery_access_logs USING btree (created_at);
CREATE INDEX IF NOT EXISTS delivery_access_logs_delivery_id_idx ON public.delivery_access_logs USING btree (delivery_id);

-- delivery_highlights
CREATE INDEX IF NOT EXISTS delivery_highlights_delivery_sort_idx ON public.delivery_highlights USING btree (delivery_id, sort_order, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS delivery_highlights_one_cover_uidx ON public.delivery_highlights USING btree (delivery_id) WHERE (role = 'cover'::text);

-- invoices
CREATE INDEX IF NOT EXISTS invoices_client_id_idx ON public.invoices USING btree (client_id);
CREATE INDEX IF NOT EXISTS invoices_client_name_idx ON public.invoices USING btree (client_name);
CREATE INDEX IF NOT EXISTS invoices_created_at_idx ON public.invoices USING btree (created_at DESC);
CREATE INDEX IF NOT EXISTS invoices_event_key_idx ON public.invoices USING btree (event_key);
CREATE INDEX IF NOT EXISTS invoices_status_idx ON public.invoices USING btree (status);

-- invoice_packages
CREATE INDEX IF NOT EXISTS idx_invoice_packages_default_name ON public.invoice_packages USING btree (is_default DESC, name);
CREATE INDEX IF NOT EXISTS idx_invoice_packages_name ON public.invoice_packages USING btree (lower(name));

-- payment_proofs
CREATE INDEX IF NOT EXISTS payment_proofs_delivery_id_idx ON public.payment_proofs USING btree (delivery_id);
CREATE INDEX IF NOT EXISTS payment_proofs_event_key_idx ON public.payment_proofs USING btree (event_key);
CREATE INDEX IF NOT EXISTS payment_proofs_invoice_id_idx ON public.payment_proofs USING btree (invoice_id);
CREATE INDEX IF NOT EXISTS payment_proofs_uploaded_at_idx ON public.payment_proofs USING btree (uploaded_at DESC);

-- print_photos
CREATE INDEX IF NOT EXISTS print_photos_delivery_sort_idx ON public.print_photos USING btree (delivery_id, sort_order, filename);

-- cull_sessions
CREATE INDEX IF NOT EXISTS cull_sessions_client_id_idx ON public.cull_sessions USING btree (client_id) WHERE (client_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS cull_sessions_delivery_id_idx ON public.cull_sessions USING btree (delivery_id);
CREATE INDEX IF NOT EXISTS cull_sessions_event_key_idx ON public.cull_sessions USING btree (event_key) WHERE (event_key IS NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS cull_sessions_event_session_uniq ON public.cull_sessions USING btree (event_key, COALESCE(booking_session_id, ''::text)) WHERE (event_key IS NOT NULL);
CREATE INDEX IF NOT EXISTS cull_sessions_invoice_id_idx ON public.cull_sessions USING btree (invoice_id) WHERE (invoice_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS cull_sessions_previews_expire_idx ON public.cull_sessions USING btree (previews_expire_at) WHERE (previews_expire_at IS NOT NULL);
CREATE INDEX IF NOT EXISTS cull_sessions_updated_idx ON public.cull_sessions USING btree (updated_at DESC);

-- cull_photos
CREATE UNIQUE INDEX IF NOT EXISTS cull_photos_session_filename_uniq ON public.cull_photos USING btree (session_id, lower(filename));
CREATE INDEX IF NOT EXISTS cull_photos_session_sort_idx ON public.cull_photos USING btree (session_id, sort_order, filename);

-- ============================================================================
-- 3. Trigger Functions & Triggers
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_current_timestamp_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_invoices_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.confirm_pending_payment_proofs()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
DECLARE
  candidate jsonb := null;
  candidates jsonb := '[]'::jsonb;
  payment_date_value date;
  payment_time_value time;
  payment_date_text text := '';
  payment_time_text text := '';
  payment_link text;
BEGIN
  IF NEW.status = 'deposit' AND COALESCE(NEW.paid_amount, 0) <= 0 THEN
    RETURN NEW;
  END IF;

  IF jsonb_typeof(NEW.invoice_data -> 'payments') = 'array' THEN
    SELECT COALESCE(jsonb_agg(p), '[]'::jsonb) INTO candidates
    FROM jsonb_array_elements(NEW.invoice_data -> 'payments') p
    WHERE lower(COALESCE(p ->> 'status', '')) = 'confirmed'
      AND NOT EXISTS (
        SELECT 1
        FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(OLD.invoice_data -> 'payments') = 'array'
            THEN OLD.invoice_data -> 'payments' ELSE '[]'::jsonb END
        ) prev
        WHERE COALESCE(prev ->> 'id', '') = COALESCE(p ->> 'id', '')
          AND lower(COALESCE(prev ->> 'status', '')) = 'confirmed'
          AND COALESCE(prev ->> 'amount', '') = COALESCE(p ->> 'amount', '')
          AND COALESCE(prev ->> 'paidAtDate', '') = COALESCE(p ->> 'paidAtDate', '')
          AND COALESCE(prev ->> 'paidAtTime', '') = COALESCE(p ->> 'paidAtTime', '')
      );
    IF jsonb_array_length(candidates) = 1 THEN
      candidate := candidates -> 0;
    ELSIF jsonb_array_length(candidates) = 0 THEN
      SELECT COALESCE(jsonb_agg(p), '[]'::jsonb) INTO candidates
      FROM jsonb_array_elements(NEW.invoice_data -> 'payments') p
      WHERE lower(COALESCE(p ->> 'status', '')) = 'confirmed';
      IF jsonb_array_length(candidates) = 1 THEN
        candidate := candidates -> 0;
      END IF;
    END IF;
  ELSIF NEW.status = 'paid' THEN
    candidate := NEW.invoice_data -> 'paidReceipt';
    IF candidate ->> 'paid' = 'false' THEN
      candidate := null;
    END IF;
  ELSIF NEW.status = 'deposit' THEN
    SELECT COALESCE(jsonb_agg(p), '[]'::jsonb) INTO candidates
    FROM jsonb_array_elements(COALESCE(NEW.invoice_data -> 'depositPayments', '[]'::jsonb)) p
    WHERE p ->> 'paid' = 'true'
      AND NOT EXISTS (
        SELECT 1
        FROM jsonb_array_elements(COALESCE(OLD.invoice_data -> 'depositPayments', '[]'::jsonb)) prev
        WHERE nullif(p ->> 'id', '') IS NOT NULL
          AND prev ->> 'id' = p ->> 'id'
          AND prev ->> 'paid' = 'true'
          AND COALESCE(prev ->> 'paidAtDate', '') = COALESCE(p ->> 'paidAtDate', '')
          AND COALESCE(prev ->> 'paidAtTime', '') = COALESCE(p ->> 'paidAtTime', '')
          AND COALESCE(prev ->> 'amount', '') = COALESCE(p ->> 'amount', '')
      );
    IF jsonb_array_length(candidates) = 1 THEN
      candidate := candidates -> 0;
    END IF;
  END IF;

  payment_date_text := COALESCE(candidate ->> 'paidAtDate', '');
  payment_time_text := COALESCE(candidate ->> 'paidAtTime', '');
  payment_link := nullif(candidate ->> 'id', '');

  IF payment_date_text ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
    BEGIN
      payment_date_value := payment_date_text::date;
    EXCEPTION WHEN OTHERS THEN
      payment_date_value := null;
    END;
  END IF;

  IF payment_time_text ~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$' THEN
    payment_time_value := payment_time_text::time;
  END IF;

  UPDATE public.payment_proofs
  SET status = 'confirmed',
      reviewed_at = now(),
      payment_date = COALESCE(payment_date_value, payment_date),
      payment_time = CASE WHEN payment_date_value IS NOT NULL THEN payment_time_value ELSE payment_time END,
      linked_payment_id = COALESCE(payment_link, linked_payment_id)
  WHERE invoice_id = NEW.id
    AND status = 'pending';

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_pending_payment_proofs() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_clients_updated_at ON public.clients;
CREATE TRIGGER trg_clients_updated_at
  BEFORE UPDATE ON public.clients
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_deliveries_updated_at ON public.deliveries;
CREATE TRIGGER trg_deliveries_updated_at
  BEFORE UPDATE ON public.deliveries
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS invoice_packages_updated_at ON public.invoice_packages;
CREATE TRIGGER invoice_packages_updated_at
  BEFORE UPDATE ON public.invoice_packages
  FOR EACH ROW EXECUTE FUNCTION public.set_current_timestamp_updated_at();

DROP TRIGGER IF EXISTS trg_invoices_updated_at ON public.invoices;
CREATE TRIGGER trg_invoices_updated_at
  BEFORE UPDATE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_update_invoices_updated_at ON public.invoices;
CREATE TRIGGER trg_update_invoices_updated_at
  BEFORE UPDATE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.update_invoices_updated_at();

DROP TRIGGER IF EXISTS trg_confirm_pending_payment_proofs ON public.invoices;
CREATE TRIGGER trg_confirm_pending_payment_proofs
  AFTER UPDATE OF status, paid_amount, invoice_data ON public.invoices
  FOR EACH ROW
  WHEN (
    (
      NEW.status = 'paid'::text
      OR (NEW.status = 'deposit'::text AND COALESCE(NEW.paid_amount, 0::bigint) > 0)
    )
    AND (
      OLD.status IS DISTINCT FROM NEW.status
      OR OLD.paid_amount IS DISTINCT FROM NEW.paid_amount
      OR (OLD.invoice_data -> 'payments'::text) IS DISTINCT FROM (NEW.invoice_data -> 'payments'::text)
      OR (OLD.invoice_data -> 'depositPayments'::text) IS DISTINCT FROM (NEW.invoice_data -> 'depositPayments'::text)
      OR (OLD.invoice_data -> 'paidReceipt'::text) IS DISTINCT FROM (NEW.invoice_data -> 'paidReceipt'::text)
    )
  )
  EXECUTE FUNCTION public.confirm_pending_payment_proofs();

-- ============================================================================
-- 4. Row Level Security (Default-Deny Public Access)
-- ============================================================================

ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_access_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_highlights ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_proofs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.print_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cull_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cull_photos ENABLE ROW LEVEL SECURITY;

REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;

-- Private payment-proofs bucket caps (5 MB, image-only allowlist)
UPDATE storage.buckets
SET
  file_size_limit = 5242880,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']
WHERE id = 'payment-proofs';
