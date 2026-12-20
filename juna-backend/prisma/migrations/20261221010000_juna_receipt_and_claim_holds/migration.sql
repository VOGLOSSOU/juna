ALTER TABLE "orders"
  ADD COLUMN "junaAutoConfirmBlockedAt" TIMESTAMP(3),
  ADD COLUMN "junaAutoConfirmBlockReason" TEXT,
  ADD COLUMN "junaPayoutBlockedAt" TIMESTAMP(3);
ALTER TABLE "support_tickets"
  ADD COLUMN "resolution" TEXT,
  ADD COLUMN "resolutionNote" TEXT,
  ADD COLUMN "resolvedBy" UUID;
-- Historical late acceptances stay manual. No deadline is silently moved.
UPDATE "orders" SET "junaAutoConfirmBlockedAt" = CURRENT_TIMESTAMP,
  "junaAutoConfirmBlockReason" = 'LATE_ACCEPTANCE'
WHERE "junaPurchaseId" IS NOT NULL AND "acceptedAt" > "autoConfirmAt"
  AND "receivedConfirmedAt" IS NULL;
-- A historical ticket closure is not proof of receipt or an authorization to pay.
UPDATE "orders" o SET "junaAutoConfirmBlockedAt" = COALESCE(o."junaAutoConfirmBlockedAt", CURRENT_TIMESTAMP),
  "junaAutoConfirmBlockReason" = COALESCE(o."junaAutoConfirmBlockReason", 'CLAIM'),
  "junaPayoutBlockedAt" = CURRENT_TIMESTAMP
WHERE o."junaPurchaseId" IS NOT NULL
  AND EXISTS (SELECT 1 FROM "support_tickets" t WHERE t."orderId" = o.id);
CREATE INDEX "orders_junaAutoConfirmBlockedAt_autoConfirmAt_idx"
  ON "orders" ("junaAutoConfirmBlockedAt", "autoConfirmAt");
CREATE INDEX "support_tickets_orderId_status_idx" ON "support_tickets" ("orderId", "status");
