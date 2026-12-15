-- StarShots DB Migration Part 27
-- Encrypted Google Drive OAuth connection storage (admin/server-side only).

CREATE TABLE IF NOT EXISTS public.google_drive_connections (
  id text PRIMARY KEY,
  email text,
  access_token_enc text,
  refresh_token_enc text,
  expires_at timestamptz,
  scope text,
  connected_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

ALTER TABLE public.google_drive_connections ENABLE ROW LEVEL SECURITY;

REVOKE ALL PRIVILEGES ON TABLE public.google_drive_connections FROM anon, authenticated;
