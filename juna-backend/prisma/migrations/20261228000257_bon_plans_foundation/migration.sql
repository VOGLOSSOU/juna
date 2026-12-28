-- CreateEnum
CREATE TYPE "MealCategory" AS ENUM ('STARTER', 'MAIN_COURSE', 'DESSERT', 'DRINK');

-- CreateEnum
CREATE TYPE "BonPlanLineRole" AS ENUM ('MAIN', 'ADDON');

-- CreateEnum
CREATE TYPE "BonPlanPriceMode" AS ENUM ('FIXED', 'VARIANT', 'FREE_AMOUNT');

-- CreateEnum
CREATE TYPE "BonPlanOrderStatus" AS ENUM ('PAID', 'ACCEPTED', 'REFUSED', 'COMPLETED', 'REFUND_PENDING', 'REFUNDED');

-- CreateEnum
CREATE TYPE "BonPlanRefundStatus" AS ENUM ('OPEN', 'CONFIRMED');

-- CreateEnum
CREATE TYPE "BonPlanPayoutMode" AS ENUM ('MANUAL', 'TRIGGERED');

-- AlterEnum
ALTER TYPE "MealType" ADD VALUE 'ANYTIME';

-- AlterTable
ALTER TABLE "meals" ADD COLUMN     "category" "MealCategory";

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "bonPlanCheckoutId" UUID;

-- AlterTable
ALTER TABLE "support_tickets" ADD COLUMN     "bonPlanOrderId" UUID;

-- CreateTable
CREATE TABLE "bon_plan_checkouts" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "providerId" UUID NOT NULL,
    "clientRequestId" UUID NOT NULL,
    "totalAmount" INTEGER NOT NULL,
    "commissionAmount" INTEGER NOT NULL,
    "netAmount" INTEGER NOT NULL,
    "deliveryMethod" "DeliveryMethod" NOT NULL,
    "deliveryAddress" TEXT,
    "deliveryCity" TEXT,
    "pickupLocation" TEXT,
    "note" TEXT,
    "linesSnapshot" JSONB NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bon_plan_checkouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bon_plan_orders" (
    "id" UUID NOT NULL,
    "orderNumber" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "providerId" UUID NOT NULL,
    "checkoutId" UUID NOT NULL,
    "totalAmount" INTEGER NOT NULL,
    "commissionAmount" INTEGER NOT NULL,
    "netAmount" INTEGER NOT NULL,
    "status" "BonPlanOrderStatus" NOT NULL DEFAULT 'PAID',
    "deliveryMethod" "DeliveryMethod" NOT NULL,
    "deliveryAddress" TEXT,
    "deliveryCity" TEXT,
    "pickupLocation" TEXT,
    "note" TEXT,
    "acceptedAt" TIMESTAMP(3),
    "refusedAt" TIMESTAMP(3),
    "refusalReason" TEXT,
    "receivedConfirmedAt" TIMESTAMP(3),
    "receivedConfirmedBy" TEXT,
    "payoutBlockedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bon_plan_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bon_plan_order_lines" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "role" "BonPlanLineRole" NOT NULL,
    "mealId" UUID,
    "mealNameSnapshot" TEXT NOT NULL,
    "priceMode" "BonPlanPriceMode" NOT NULL,
    "pricingId" UUID,
    "pricingLabelSnapshot" TEXT,
    "unitPrice" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "includedItemsSnapshot" JSONB,

    CONSTRAINT "bon_plan_order_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bon_plan_refunds" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "amount" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "BonPlanRefundStatus" NOT NULL DEFAULT 'OPEN',
    "reference" TEXT,
    "adminActorId" UUID,
    "confirmedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bon_plan_refunds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bon_plan_payouts" (
    "id" UUID NOT NULL,
    "providerId" UUID NOT NULL,
    "amount" INTEGER NOT NULL,
    "phoneNumber" TEXT,
    "network" "PayoutNetwork",
    "status" "PayoutStatus" NOT NULL DEFAULT 'PENDING',
    "mode" "BonPlanPayoutMode" NOT NULL DEFAULT 'MANUAL',
    "reference" TEXT,
    "manualReference" TEXT,
    "manualNote" TEXT,
    "adminActorId" UUID,
    "gatewayResponse" JSONB,
    "needsReview" BOOLEAN NOT NULL DEFAULT false,
    "reviewReason" TEXT,
    "attemptStartedAt" TIMESTAMP(3),
    "lastCheckedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bon_plan_payouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bon_plan_payout_orders" (
    "id" UUID NOT NULL,
    "payoutId" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "amount" INTEGER NOT NULL,

    CONSTRAINT "bon_plan_payout_orders_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "bon_plan_checkouts_clientRequestId_key" ON "bon_plan_checkouts"("clientRequestId");

-- CreateIndex
CREATE INDEX "bon_plan_checkouts_userId_idx" ON "bon_plan_checkouts"("userId");

-- CreateIndex
CREATE INDEX "bon_plan_checkouts_providerId_idx" ON "bon_plan_checkouts"("providerId");

-- CreateIndex
CREATE UNIQUE INDEX "bon_plan_orders_orderNumber_key" ON "bon_plan_orders"("orderNumber");

-- CreateIndex
CREATE UNIQUE INDEX "bon_plan_orders_checkoutId_key" ON "bon_plan_orders"("checkoutId");

-- CreateIndex
CREATE INDEX "bon_plan_orders_userId_idx" ON "bon_plan_orders"("userId");

-- CreateIndex
CREATE INDEX "bon_plan_orders_providerId_idx" ON "bon_plan_orders"("providerId");

-- CreateIndex
CREATE INDEX "bon_plan_orders_status_idx" ON "bon_plan_orders"("status");

-- CreateIndex
CREATE INDEX "bon_plan_order_lines_orderId_idx" ON "bon_plan_order_lines"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "bon_plan_refunds_orderId_key" ON "bon_plan_refunds"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "bon_plan_payouts_reference_key" ON "bon_plan_payouts"("reference");

-- CreateIndex
CREATE INDEX "bon_plan_payouts_providerId_idx" ON "bon_plan_payouts"("providerId");

-- CreateIndex
CREATE INDEX "bon_plan_payouts_status_lastCheckedAt_idx" ON "bon_plan_payouts"("status", "lastCheckedAt");

-- CreateIndex
CREATE UNIQUE INDEX "bon_plan_payout_orders_orderId_key" ON "bon_plan_payout_orders"("orderId");

-- CreateIndex
CREATE INDEX "bon_plan_payout_orders_payoutId_idx" ON "bon_plan_payout_orders"("payoutId");

-- CreateIndex
CREATE INDEX "meals_category_idx" ON "meals"("category");

-- CreateIndex
CREATE UNIQUE INDEX "payments_bonPlanCheckoutId_key" ON "payments"("bonPlanCheckoutId");

-- CreateIndex
CREATE INDEX "support_tickets_bonPlanOrderId_status_idx" ON "support_tickets"("bonPlanOrderId", "status");

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_bonPlanCheckoutId_fkey" FOREIGN KEY ("bonPlanCheckoutId") REFERENCES "bon_plan_checkouts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bon_plan_checkouts" ADD CONSTRAINT "bon_plan_checkouts_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bon_plan_checkouts" ADD CONSTRAINT "bon_plan_checkouts_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "providers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bon_plan_orders" ADD CONSTRAINT "bon_plan_orders_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bon_plan_orders" ADD CONSTRAINT "bon_plan_orders_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "providers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bon_plan_orders" ADD CONSTRAINT "bon_plan_orders_checkoutId_fkey" FOREIGN KEY ("checkoutId") REFERENCES "bon_plan_checkouts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bon_plan_order_lines" ADD CONSTRAINT "bon_plan_order_lines_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "bon_plan_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bon_plan_order_lines" ADD CONSTRAINT "bon_plan_order_lines_mealId_fkey" FOREIGN KEY ("mealId") REFERENCES "meals"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bon_plan_refunds" ADD CONSTRAINT "bon_plan_refunds_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "bon_plan_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bon_plan_payouts" ADD CONSTRAINT "bon_plan_payouts_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "providers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bon_plan_payout_orders" ADD CONSTRAINT "bon_plan_payout_orders_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "bon_plan_payouts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bon_plan_payout_orders" ADD CONSTRAINT "bon_plan_payout_orders_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "bon_plan_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_bonPlanOrderId_fkey" FOREIGN KEY ("bonPlanOrderId") REFERENCES "bon_plan_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

