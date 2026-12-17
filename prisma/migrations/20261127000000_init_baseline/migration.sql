-- V4.1 fix: baseline migration. Creates the original V1-V3 tables
-- (chat_sessions, chat_messages, product_usefulness_cache, client_configs,
-- image_search_logs, unanswered_questions, pending_return_requests,
-- stock_alert_subscriptions). Earlier versions were developed with
-- `prisma db push`, so no baseline migration existed and the V4 migration
-- failed on a fresh database (P3006/P1014: pending_return_requests did
-- not exist in the shadow database). Generated with prisma migrate diff
-- from the pre-V4, pre-settings schema; table/index set verified equal
-- to the full V4 schema when combined with the two later migrations.

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "chat_sessions" (
    "id" TEXT NOT NULL,
    "clientKey" TEXT NOT NULL,
    "visitorId" TEXT,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "chat_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_messages" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "intent" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_usefulness_cache" (
    "id" TEXT NOT NULL,
    "clientKey" TEXT NOT NULL,
    "productKey" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "question" TEXT NOT NULL DEFAULT 'usefulness',
    "summary" TEXT NOT NULL,
    "sources" JSONB NOT NULL DEFAULT '[]',
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "product_usefulness_cache_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_configs" (
    "id" TEXT NOT NULL,
    "clientKey" TEXT NOT NULL,
    "shopName" TEXT,
    "shopApiBaseUrl" TEXT,
    "features" JSONB NOT NULL DEFAULT '{}',
    "licenseStatus" TEXT NOT NULL DEFAULT 'TRIAL',
    "validUntil" TIMESTAMP(3),
    "config" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "image_search_logs" (
    "id" TEXT NOT NULL,
    "clientKey" TEXT NOT NULL,
    "sessionId" TEXT,
    "storageProvider" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "storageUrl" TEXT,
    "visionTerms" TEXT,
    "matchedProductIds" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "image_search_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "unanswered_questions" (
    "id" TEXT NOT NULL,
    "clientKey" TEXT NOT NULL,
    "sessionId" TEXT,
    "question" TEXT NOT NULL,
    "intent" TEXT,
    "resolved" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "unanswered_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pending_return_requests" (
    "id" TEXT NOT NULL,
    "referenceId" TEXT NOT NULL,
    "clientKey" TEXT NOT NULL,
    "sessionId" TEXT,
    "orderNumber" TEXT NOT NULL,
    "phone" TEXT,
    "item" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING_SUPPORT_FOLLOWUP',
    "shopReference" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pending_return_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_alert_subscriptions" (
    "id" TEXT NOT NULL,
    "clientKey" TEXT NOT NULL,
    "sessionId" TEXT,
    "productRef" TEXT NOT NULL,
    "productName" TEXT,
    "contact" TEXT NOT NULL,
    "readyToNotify" BOOLEAN NOT NULL DEFAULT false,
    "notified" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_alert_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "chat_sessions_clientKey_createdAt_idx" ON "chat_sessions"("clientKey", "createdAt");

-- CreateIndex
CREATE INDEX "chat_messages_sessionId_createdAt_idx" ON "chat_messages"("sessionId", "createdAt");

-- CreateIndex
CREATE INDEX "product_usefulness_cache_expiresAt_idx" ON "product_usefulness_cache"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "product_usefulness_cache_clientKey_productKey_question_key" ON "product_usefulness_cache"("clientKey", "productKey", "question");

-- CreateIndex
CREATE UNIQUE INDEX "client_configs_clientKey_key" ON "client_configs"("clientKey");

-- CreateIndex
CREATE INDEX "image_search_logs_clientKey_createdAt_idx" ON "image_search_logs"("clientKey", "createdAt");

-- CreateIndex
CREATE INDEX "image_search_logs_expiresAt_idx" ON "image_search_logs"("expiresAt");

-- CreateIndex
CREATE INDEX "unanswered_questions_clientKey_resolved_createdAt_idx" ON "unanswered_questions"("clientKey", "resolved", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "pending_return_requests_referenceId_key" ON "pending_return_requests"("referenceId");

-- CreateIndex
CREATE INDEX "pending_return_requests_clientKey_status_createdAt_idx" ON "pending_return_requests"("clientKey", "status", "createdAt");

-- CreateIndex
CREATE INDEX "stock_alert_subscriptions_clientKey_notified_readyToNotify_idx" ON "stock_alert_subscriptions"("clientKey", "notified", "readyToNotify");

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "chat_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

