-- Licence commander per client. WebCraft is optional: embedded (chatbot
-- feature inside a product project licence), webcraft-standalone (chatbot
-- sold as its own WebCraft project), admin-only (Owner Console only).
-- Existing clients were provisioned/commanded via WebCraft, hence default.
ALTER TABLE "client_configs" ADD COLUMN IF NOT EXISTS "licenceCommander" TEXT NOT NULL DEFAULT 'webcraft-standalone';
CREATE INDEX IF NOT EXISTS "client_configs_licenceCommander_idx" ON "client_configs"("licenceCommander");
