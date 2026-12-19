-- AlterTable: reconciliation fields for QrestoPaymentAttempt (mirrors PaymentAttempt)
ALTER TABLE "qresto_payment_attempts" ADD COLUMN "lastCheckedAt" TIMESTAMP(3);
ALTER TABLE "qresto_payment_attempts" ADD COLUMN "needsReview" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "qresto_payment_attempts" ADD COLUMN "reviewReason" TEXT;
