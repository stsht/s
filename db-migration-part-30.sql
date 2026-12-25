-- db-migration-part-30.sql
-- Public booking inquiries table for starshots.id homepage.
-- Stored separately from confirmed events/deliveries so unverified inquiries
-- never pollute client galleries. All access goes through _worker.js using
-- the service role key.

CREATE TABLE IF NOT EXISTS public.booking_inquiries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  name text NOT NULL,
  occasion text NOT NULL,
  event_date text NOT NULL DEFAULT '',
  contact_channel text NOT NULL CHECK (contact_channel IN ('whatsapp', 'instagram')),
  contact_value text NOT NULL,
  notes text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'replied', 'converted', 'spam')),
  client_ip text NOT NULL DEFAULT '',
  user_agent text NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_booking_inquiries_status_created
  ON public.booking_inquiries (status, created_at DESC);

ALTER TABLE public.booking_inquiries ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.booking_inquiries FROM PUBLIC, anon, authenticated;
