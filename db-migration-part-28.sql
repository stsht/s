-- Part 28: Per-photo Hero Highlights focal point (object-position X/Y percentage, 0-100, default 50)
-- Safe to re-run.
ALTER TABLE public.delivery_highlights
  ADD COLUMN IF NOT EXISTS focal_x SMALLINT NOT NULL DEFAULT 50,
  ADD COLUMN IF NOT EXISTS focal_y SMALLINT NOT NULL DEFAULT 50;
