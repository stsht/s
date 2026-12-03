-- Part 21: Connect /cull sessions to /db events (clients, invoices, event_key, booking_session_id) (PR #275)
-- Safe to re-run. Strictly private (RLS remains enabled on cull_sessions with 0 public policies).

ALTER TABLE public.cull_sessions
  ADD COLUMN IF NOT EXISTS client_id UUID REFERENCES public.clients(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS invoice_id UUID REFERENCES public.invoices(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS event_key TEXT,
  ADD COLUMN IF NOT EXISTS booking_session_id TEXT;

CREATE INDEX IF NOT EXISTS cull_sessions_event_key_idx
  ON public.cull_sessions (event_key)
  WHERE event_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS cull_sessions_client_id_idx
  ON public.cull_sessions (client_id)
  WHERE client_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS cull_sessions_invoice_id_idx
  ON public.cull_sessions (invoice_id)
  WHERE invoice_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS cull_sessions_event_session_uniq
  ON public.cull_sessions (event_key, COALESCE(booking_session_id, ''))
  WHERE event_key IS NOT NULL;
