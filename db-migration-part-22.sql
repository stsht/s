++ b/db-migration-part-22.sql
-- Part 22: Persist WebGL /edit adjustments (Lights, WB, HSL, Effects) on cull_photos
-- Enables full Lightroom-style cloud editing on top of existing /cull sessions & R2 WebP previews.

ALTER TABLE public.cull_photos
  ADD COLUMN IF NOT EXISTS edit_settings JSONB DEFAULT NULL;