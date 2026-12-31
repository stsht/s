-- db-migration-part-31.sql: StarShots Invitations Engine (Kids & Family Celebrations + Multi-Scale Events)
-- Safe to run on Supabase SQL Editor (idempotent IF NOT EXISTS + strict zero-trust RLS lockdown).

CREATE TABLE IF NOT EXISTS public.invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'published', 'paused', 'archived')),
  tier TEXT NOT NULL DEFAULT 'launch_free'
    CHECK (tier IN ('launch_free', 'client_complimentary', 'poster_paid', 'editorial_paid', 'pro_paid')),
  mode TEXT NOT NULL DEFAULT 'editorial'
    CHECK (mode IN ('poster', 'editorial')),
  event_type TEXT NOT NULL DEFAULT 'birthday'
    CHECK (event_type IN ('fullmoon', 'four_months', 'birthday', 'intimate', 'celebration')),
  theme_id TEXT NOT NULL DEFAULT 'korean-pastel',

  -- Host & Studio CRM Linkage
  host_name TEXT NOT NULL,
  host_contact TEXT NOT NULL,
  host_contact_channel TEXT NOT NULL DEFAULT 'whatsapp'
    CHECK (host_contact_channel IN ('whatsapp', 'instagram')),
  host_access_hash TEXT NOT NULL,
  client_id UUID REFERENCES public.clients(id) ON DELETE SET NULL,
  delivery_id UUID REFERENCES public.deliveries(id) ON DELETE SET NULL,
  inquiry_id UUID REFERENCES public.booking_inquiries(id) ON DELETE SET NULL,

  -- Core Event Details
  title TEXT NOT NULL,
  subtitle TEXT DEFAULT '',
  event_date DATE,
  event_time TEXT DEFAULT '',
  venue_name TEXT DEFAULT '',
  venue_address TEXT DEFAULT '',
  maps_url TEXT DEFAULT '',
  content_json JSONB NOT NULL DEFAULT '{}'::jsonb,

  -- R2 Media strictly isolated under `invitations/<id>/`
  cover_r2_key TEXT DEFAULT '',
  media_json JSONB NOT NULL DEFAULT '[]'::jsonb,

  -- Lifecycle & Metrics
  view_count INTEGER NOT NULL DEFAULT 0,
  published_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS invitations_status_created_idx
  ON public.invitations (status, created_at DESC);
CREATE INDEX IF NOT EXISTS invitations_event_date_idx
  ON public.invitations (event_date DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS invitations_client_id_idx
  ON public.invitations (client_id) WHERE client_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.invitation_rsvps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invitation_id UUID NOT NULL REFERENCES public.invitations(id) ON DELETE CASCADE,
  honorific TEXT NOT NULL DEFAULT ''
    CHECK (honorific IN ('', 'Mr.', 'Ms.', 'Mrs.')),
  guest_name TEXT NOT NULL,
  display_name TEXT NOT NULL,
  guest_group TEXT DEFAULT '',
  attendance TEXT NOT NULL CHECK (attendance IN ('yes', 'no', 'maybe')),
  adults_count INTEGER NOT NULL DEFAULT 1 CHECK (adults_count >= 0 AND adults_count <= 20),
  kids_count INTEGER NOT NULL DEFAULT 0 CHECK (kids_count >= 0 AND kids_count <= 20),
  total_pax INTEGER GENERATED ALWAYS AS (adults_count + kids_count) STORED,
  wish_message TEXT DEFAULT '',
  dietary_note TEXT DEFAULT '',
  is_hidden BOOLEAN NOT NULL DEFAULT FALSE,
  ip_hash TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS invitation_rsvps_inv_created_idx
  ON public.invitation_rsvps (invitation_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.invitation_guests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invitation_id UUID NOT NULL REFERENCES public.invitations(id) ON DELETE CASCADE,
  honorific TEXT NOT NULL DEFAULT ''
    CHECK (honorific IN ('', 'Mr.', 'Ms.', 'Mrs.')),
  guest_name TEXT NOT NULL,
  guest_group TEXT DEFAULT '',
  guest_token TEXT NOT NULL,
  max_pax INTEGER NOT NULL DEFAULT 2 CHECK (max_pax >= 1 AND max_pax <= 20),
  table_label TEXT DEFAULT '',
  checked_in_at TIMESTAMPTZ,
  checked_in_pax INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (invitation_id, guest_token)
);

-- Strict Zero-Trust RLS Lockdown (matching db-migration-part-29 & 30)
ALTER TABLE public.invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invitation_rsvps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invitation_guests ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.invitations FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.invitation_rsvps FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.invitation_guests FROM PUBLIC, anon, authenticated;
