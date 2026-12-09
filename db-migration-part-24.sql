-- Part 24: Client self-service gallery password change & session invalidation (Step 4)
-- password_version is embedded into v3 ss_gallery_session cookies so changing or
-- resetting a gallery password immediately invalidates all prior sessions on other devices.
-- password_set_by_client flags deliveries where the client set a private custom password
-- (clearing the admin-readable [SS_ENC_PASS:...] marker while keeping admin Reset Password).
-- Safe to re-run.

ALTER TABLE public.deliveries
  ADD COLUMN IF NOT EXISTS password_version INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS password_set_by_client BOOLEAN NOT NULL DEFAULT false;
