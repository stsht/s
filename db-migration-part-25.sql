-- Part 25: Personal Vault Link (/v/<vaultCode>) for repeat clients (Step 5)
-- Stores opt-in vault code, enabled flag, PBKDF2-SHA256 passcode hash, and
-- vault_version on public.clients so passcode resets / link regenerations
-- immediately invalidate all existing ss_vault_session cookies.
-- Safe to re-run. RLS remains enabled on public.clients with 0 public policies.

ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS vault_code TEXT,
  ADD COLUMN IF NOT EXISTS vault_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS vault_passcode_hash TEXT,
  ADD COLUMN IF NOT EXISTS vault_version INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS vault_updated_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS clients_vault_code_unique_idx
  ON public.clients (vault_code)
  WHERE vault_code IS NOT NULL;

ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;
