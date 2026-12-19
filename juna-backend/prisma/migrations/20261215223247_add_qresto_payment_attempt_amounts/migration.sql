-- AlterTable: fige le montant/pourboire demandés sur une tentative de paiement QResto
ALTER TABLE "qresto_payment_attempts" ADD COLUMN "requestedSubtotalFcfa" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "qresto_payment_attempts" ADD COLUMN "requestedTipFcfa" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "qresto_payment_attempts" ALTER COLUMN "requestedSubtotalFcfa" DROP DEFAULT;
ALTER TABLE "qresto_payment_attempts" ALTER COLUMN "requestedTipFcfa" DROP DEFAULT;
