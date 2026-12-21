ALTER TABLE "payouts" ADD COLUMN "attemptStartedAt" TIMESTAMP(3);
ALTER TABLE "notifications" ADD COLUMN "eventKey" TEXT;
CREATE UNIQUE INDEX "notifications_eventKey_key" ON "notifications"("eventKey");
CREATE TABLE "juna_email_deliveries" (
 "id" UUID NOT NULL, "eventKey" TEXT NOT NULL, "email" TEXT NOT NULL,
 "title" TEXT NOT NULL, "message" TEXT NOT NULL, "sentAt" TIMESTAMP(3),
 "claimToken" UUID, "nextAttemptAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "juna_email_deliveries_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "juna_email_deliveries_eventKey_key" ON "juna_email_deliveries"("eventKey");
CREATE INDEX "juna_email_deliveries_sentAt_nextAttemptAt_idx" ON "juna_email_deliveries"("sentAt", "nextAttemptAt");
