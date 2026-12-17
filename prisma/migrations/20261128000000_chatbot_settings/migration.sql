-- V3.2: standalone-mode settings overrides (chatbot admin page, mode B).
-- Applied automatically by `npx prisma migrate dev` / `prisma migrate deploy`
-- together with the rest of the schema. Safe on existing databases: it only
-- creates the new chatbot_settings table and touches nothing else.
CREATE TABLE IF NOT EXISTS "chatbot_settings" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chatbot_settings_pkey" PRIMARY KEY ("key")
);
