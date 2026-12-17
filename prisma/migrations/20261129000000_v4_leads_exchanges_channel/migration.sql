-- V4: lead capture table, exchange typing on pending returns, chat channel.
CREATE TABLE "leads" (
    "id" TEXT NOT NULL,
    "clientKey" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "phone" TEXT NOT NULL DEFAULT '',
    "email" TEXT NOT NULL DEFAULT '',
    "address" TEXT,
    "channel" TEXT NOT NULL DEFAULT 'web',
    "source" TEXT,
    "productInterest" TEXT,
    "optIn" BOOLEAN NOT NULL DEFAULT true,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "linkedOrderRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "leads_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "leads_clientKey_phone_idx" ON "leads"("clientKey", "phone");
CREATE INDEX "leads_clientKey_status_createdAt_idx" ON "leads"("clientKey", "status", "createdAt");

ALTER TABLE "pending_return_requests" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'RETURN';
ALTER TABLE "pending_return_requests" ADD COLUMN "replacementProduct" TEXT;
ALTER TABLE "pending_return_requests" ADD COLUMN "replacementVariant" TEXT;

ALTER TABLE "chat_sessions" ADD COLUMN "channel" TEXT NOT NULL DEFAULT 'web';
