-- Le Juna : pass multi-restos (voir docs/le-juna.md) -- nouveaux modèles additifs + extension optionnelle d'Order/Payment/Payout, aucune perte de données.
-- CreateEnum
CREATE TYPE "CreditMovementType" AS ENUM ('GRANTED', 'RESERVED', 'RESTORED');

-- AlterEnum
ALTER TYPE "OrderStatus" ADD VALUE 'ACCEPTED';

-- AlterTable
ALTER TABLE "meals" ADD COLUMN     "includedItems" JSONB;

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "acceptedAt" TIMESTAMP(3),
ADD COLUMN     "autoConfirmAt" TIMESTAMP(3),
ADD COLUMN     "cancellationReason" TEXT,
ADD COLUMN     "cancelledAt" TIMESTAMP(3),
ADD COLUMN     "junaPurchaseId" UUID,
ADD COLUMN     "mealId" UUID,
ADD COLUMN     "mealNameSnapshot" TEXT,
ADD COLUMN     "receivedConfirmedAt" TIMESTAMP(3),
ADD COLUMN     "receivedConfirmedBy" TEXT,
ADD COLUMN     "refusedAt" TIMESTAMP(3),
ALTER COLUMN "subscriptionId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "junaCheckoutId" UUID,
ALTER COLUMN "orderId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "payouts" ADD COLUMN     "manualNote" TEXT,
ADD COLUMN     "manualReference" TEXT,
ALTER COLUMN "orderId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "juna_offers" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "price" DOUBLE PRECISION NOT NULL,
    "mealsIncluded" INTEGER NOT NULL,
    "mealType" "MealType" NOT NULL,
    "validityDays" INTEGER NOT NULL,
    "bonusMeals" INTEGER NOT NULL DEFAULT 0,
    "promoLabel" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "juna_offers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "juna_offer_items" (
    "id" UUID NOT NULL,
    "offerId" UUID NOT NULL,
    "mealId" UUID NOT NULL,

    CONSTRAINT "juna_offer_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "juna_checkouts" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "offerId" UUID NOT NULL,
    "clientRequestId" UUID NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "mealsIncludedSnapshot" INTEGER NOT NULL,
    "bonusMealsSnapshot" INTEGER NOT NULL,
    "validityDaysSnapshot" INTEGER NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "juna_checkouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "juna_purchases" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "offerId" UUID NOT NULL,
    "checkoutId" UUID NOT NULL,
    "mealsTotal" INTEGER NOT NULL,
    "mealsRemaining" INTEGER NOT NULL,
    "purchasedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "juna_purchases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "juna_credit_movements" (
    "id" UUID NOT NULL,
    "purchaseId" UUID NOT NULL,
    "orderId" UUID,
    "type" "CreditMovementType" NOT NULL,
    "quantity" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "juna_credit_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payout_orders" (
    "id" UUID NOT NULL,
    "payoutId" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "payout_orders_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "juna_offers_isActive_idx" ON "juna_offers"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "juna_offer_items_offerId_mealId_key" ON "juna_offer_items"("offerId", "mealId");

-- CreateIndex
CREATE UNIQUE INDEX "juna_checkouts_clientRequestId_key" ON "juna_checkouts"("clientRequestId");

-- CreateIndex
CREATE INDEX "juna_checkouts_userId_idx" ON "juna_checkouts"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "juna_purchases_checkoutId_key" ON "juna_purchases"("checkoutId");

-- CreateIndex
CREATE INDEX "juna_purchases_userId_idx" ON "juna_purchases"("userId");

-- CreateIndex
CREATE INDEX "juna_purchases_expiresAt_idx" ON "juna_purchases"("expiresAt");

-- CreateIndex
CREATE INDEX "juna_credit_movements_purchaseId_idx" ON "juna_credit_movements"("purchaseId");

-- CreateIndex
CREATE UNIQUE INDEX "juna_credit_movements_orderId_type_key" ON "juna_credit_movements"("orderId", "type");

-- CreateIndex
CREATE UNIQUE INDEX "payout_orders_orderId_key" ON "payout_orders"("orderId");

-- CreateIndex
CREATE INDEX "payout_orders_payoutId_idx" ON "payout_orders"("payoutId");

-- CreateIndex
CREATE INDEX "orders_junaPurchaseId_idx" ON "orders"("junaPurchaseId");

-- CreateIndex
CREATE INDEX "orders_status_autoConfirmAt_idx" ON "orders"("status", "autoConfirmAt");

-- CreateIndex
CREATE UNIQUE INDEX "payments_junaCheckoutId_key" ON "payments"("junaCheckoutId");

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_junaPurchaseId_fkey" FOREIGN KEY ("junaPurchaseId") REFERENCES "juna_purchases"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_mealId_fkey" FOREIGN KEY ("mealId") REFERENCES "meals"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_junaCheckoutId_fkey" FOREIGN KEY ("junaCheckoutId") REFERENCES "juna_checkouts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "juna_offer_items" ADD CONSTRAINT "juna_offer_items_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "juna_offers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "juna_offer_items" ADD CONSTRAINT "juna_offer_items_mealId_fkey" FOREIGN KEY ("mealId") REFERENCES "meals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "juna_checkouts" ADD CONSTRAINT "juna_checkouts_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "juna_checkouts" ADD CONSTRAINT "juna_checkouts_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "juna_offers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "juna_purchases" ADD CONSTRAINT "juna_purchases_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "juna_purchases" ADD CONSTRAINT "juna_purchases_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "juna_offers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "juna_purchases" ADD CONSTRAINT "juna_purchases_checkoutId_fkey" FOREIGN KEY ("checkoutId") REFERENCES "juna_checkouts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "juna_credit_movements" ADD CONSTRAINT "juna_credit_movements_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "juna_purchases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "juna_credit_movements" ADD CONSTRAINT "juna_credit_movements_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payout_orders" ADD CONSTRAINT "payout_orders_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "payouts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payout_orders" ADD CONSTRAINT "payout_orders_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

