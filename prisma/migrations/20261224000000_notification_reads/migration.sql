CREATE TABLE "notification_reads" (
  "id" TEXT NOT NULL, "audience" TEXT NOT NULL, "actorId" TEXT NOT NULL,
  "clientKey" TEXT, "notifKey" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "notification_reads_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "notification_reads_audience_actorId_notifKey_key" ON "notification_reads"("audience","actorId","notifKey");
CREATE INDEX "notification_reads_audience_actorId_idx" ON "notification_reads"("audience","actorId");
