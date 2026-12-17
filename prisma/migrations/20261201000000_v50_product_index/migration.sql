-- V5.0: product knowledge index for problem→solution matching at any
-- catalogue size (see src/app/modules/ProductIndex). One row per shop
-- product per client: the enriched semantic document, its content hash
-- (change detection — only changed products are re-embedded), the stored
-- product evidence (WITHOUT price/stock: answers always re-fetch those
-- live from the shop) and the embedding vector as plain JSON — no
-- pgvector extension required, cosine ranking happens in the app.
CREATE TABLE "product_index_entries" (
    "id" TEXT NOT NULL,
    "clientKey" TEXT NOT NULL,
    "shopProductId" TEXT NOT NULL,
    "slug" TEXT,
    "name" TEXT NOT NULL,
    "document" TEXT NOT NULL,
    "helpsWith" JSONB NOT NULL DEFAULT '[]',
    "productJson" JSONB NOT NULL,
    "contentHash" TEXT NOT NULL,
    "embedding" JSONB,
    "embeddingId" TEXT NOT NULL,
    "indexedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "product_index_entries_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "product_index_entries_clientKey_shopProductId_key" ON "product_index_entries"("clientKey", "shopProductId");

CREATE INDEX "product_index_entries_clientKey_idx" ON "product_index_entries"("clientKey");
