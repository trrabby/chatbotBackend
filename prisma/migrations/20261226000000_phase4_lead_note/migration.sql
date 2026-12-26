-- Phase 4 (portal inbox): staff handling note on a lead. Additive only.
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "note" TEXT;
