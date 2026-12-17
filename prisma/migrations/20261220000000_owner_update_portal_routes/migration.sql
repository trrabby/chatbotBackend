-- Owner update 17 Dec 2026 (backend): portal preset-password users +
-- manual memory category. Additive only; connector routes + settings
-- registry ride existing JSON / chatbot_settings rows (no table needed).
ALTER TABLE "portal_users" ADD COLUMN IF NOT EXISTS "username" TEXT;
ALTER TABLE "portal_users" ADD COLUMN IF NOT EXISTS "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "portal_users" ADD COLUMN IF NOT EXISTS "passwordChangedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX IF NOT EXISTS "portal_users_clientKey_username_key" ON "portal_users"("clientKey", "username");
CREATE INDEX IF NOT EXISTS "portal_users_username_idx" ON "portal_users"("username");
ALTER TABLE "knowledge_entries" ADD COLUMN IF NOT EXISTS "category" TEXT;
