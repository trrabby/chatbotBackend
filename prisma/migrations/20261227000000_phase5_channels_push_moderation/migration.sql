-- Phase 5 (channels live): web-push sender stamps, stock-alert real-send
-- tracking, FB comment moderation queue, email delivery status.
-- Additive only — no drops, no rewrites of existing rows.

ALTER TABLE "push_subscriptions" ADD COLUMN IF NOT EXISTS "lastDeliveredAt" TIMESTAMP(3);
ALTER TABLE "push_subscriptions" ADD COLUMN IF NOT EXISTS "lastError" TEXT;
ALTER TABLE "push_subscriptions" ADD COLUMN IF NOT EXISTS "failureCount" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "stock_alert_subscriptions" ADD COLUMN IF NOT EXISTS "attemptCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "stock_alert_subscriptions" ADD COLUMN IF NOT EXISTS "lastAttemptAt" TIMESTAMP(3);
ALTER TABLE "stock_alert_subscriptions" ADD COLUMN IF NOT EXISTS "lastChannel" TEXT;
ALTER TABLE "stock_alert_subscriptions" ADD COLUMN IF NOT EXISTS "lastError" TEXT;
ALTER TABLE "stock_alert_subscriptions" ADD COLUMN IF NOT EXISTS "notifiedChannel" TEXT;

CREATE TABLE IF NOT EXISTS "fb_comment_moderation" (
    "id" TEXT NOT NULL,
    "clientKey" TEXT NOT NULL,
    "pageId" TEXT NOT NULL DEFAULT '',
    "commentId" TEXT NOT NULL,
    "postId" TEXT,
    "senderId" TEXT,
    "senderName" TEXT,
    "message" TEXT NOT NULL DEFAULT '',
    "matchedRules" JSONB NOT NULL DEFAULT '[]',
    "mode" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "action" TEXT,
    "actorType" TEXT,
    "actorId" TEXT,
    "graphStatus" INTEGER,
    "error" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decidedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "fb_comment_moderation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "fb_comment_moderation_clientKey_commentId_key" ON "fb_comment_moderation"("clientKey", "commentId");
CREATE INDEX IF NOT EXISTS "fb_comment_moderation_clientKey_status_createdAt_idx" ON "fb_comment_moderation"("clientKey", "status", "createdAt");

CREATE TABLE IF NOT EXISTS "email_deliveries" (
    "id" TEXT NOT NULL,
    "clientKey" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'test',
    "recipientMasked" TEXT NOT NULL DEFAULT '',
    "recipientDomain" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "messageId" TEXT,
    "latencyMs" INTEGER NOT NULL DEFAULT 0,
    "detail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "email_deliveries_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "email_deliveries_clientKey_createdAt_idx" ON "email_deliveries"("clientKey", "createdAt");
CREATE INDEX IF NOT EXISTS "email_deliveries_kind_status_createdAt_idx" ON "email_deliveries"("kind", "status", "createdAt");
