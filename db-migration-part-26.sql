-- StarShots DB Migration Part 26
-- Least-privilege table/sequence grants, payment-proofs bucket defense-in-depth,
-- and moving pg_trgm out of public schema to clear Supabase Security Advisor warning.

-- 1. Revoke all unnecessary table & sequence privileges from public roles (Worker uses service_role).
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;

-- 2. Enforce conservative bucket-level size (5 MB) and image MIME allowlist on private payment-proofs bucket.
UPDATE storage.buckets
SET
  file_size_limit = 5242880,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']
WHERE id = 'payment-proofs';

-- 3. Move pg_trgm extension from public to extensions schema (relocatable; preserves existing GIN indexes).
CREATE SCHEMA IF NOT EXISTS extensions;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_extension e
    JOIN pg_namespace n ON n.oid = e.extnamespace
    WHERE e.extname = 'pg_trgm' AND n.nspname = 'public'
  ) THEN
    ALTER EXTENSION pg_trgm SET SCHEMA extensions;
  END IF;
END $$;
