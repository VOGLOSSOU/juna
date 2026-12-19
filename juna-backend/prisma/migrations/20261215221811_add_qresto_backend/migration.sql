-- CreateEnum
CREATE TYPE "QrestoStaffRole" AS ENUM ('kitchen', 'staff', 'admin');

-- CreateEnum
CREATE TYPE "QrestoTableStatus" AS ENUM ('free', 'occupied', 'bill_requested', 'paid');

-- CreateEnum
CREATE TYPE "QrestoOrderStatus" AS ENUM ('pending', 'preparing', 'ready', 'completed', 'cancelled');

-- CreateEnum
CREATE TYPE "QrestoPaymentChannel" AS ENUM ('feexpay', 'cash', 'tpe');

-- CreateEnum
CREATE TYPE "QrestoPaymentAttemptStatus" AS ENUM ('PENDING', 'SUCCESS', 'FAILED');

-- CreateTable
CREATE TABLE "qresto_restaurants" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'FCFA',
    "providerId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "qresto_restaurants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qresto_categories" (
    "id" UUID NOT NULL,
    "restaurantId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "qresto_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qresto_dishes" (
    "id" UUID NOT NULL,
    "restaurantId" UUID NOT NULL,
    "categoryId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "priceFcfa" INTEGER NOT NULL,
    "imageUrl" TEXT NOT NULL,
    "available" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "qresto_dishes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qresto_tables" (
    "id" UUID NOT NULL,
    "restaurantId" UUID NOT NULL,
    "tableNumber" INTEGER NOT NULL,
    "status" "QrestoTableStatus" NOT NULL DEFAULT 'free',
    "activeSessionId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "qresto_tables_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qresto_table_sessions" (
    "id" UUID NOT NULL,
    "restaurantId" UUID NOT NULL,
    "tableNumber" INTEGER NOT NULL,
    "status" "QrestoTableStatus" NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "qresto_table_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qresto_orders" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "restaurantId" UUID NOT NULL,
    "tableNumber" INTEGER NOT NULL,
    "orderNumber" TEXT NOT NULL,
    "items" JSONB NOT NULL,
    "kitchenNote" TEXT,
    "status" "QrestoOrderStatus" NOT NULL DEFAULT 'pending',
    "cancellationReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "qresto_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qresto_payments" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "restaurantId" UUID NOT NULL,
    "tableNumber" INTEGER NOT NULL,
    "reference" TEXT NOT NULL,
    "channel" "QrestoPaymentChannel" NOT NULL,
    "operator" TEXT,
    "phoneNumber" TEXT,
    "subtotalFcfa" INTEGER NOT NULL,
    "tipFcfa" INTEGER NOT NULL DEFAULT 0,
    "totalFcfa" INTEGER NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "qresto_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qresto_payment_attempts" (
    "id" UUID NOT NULL,
    "restaurantId" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "reference" TEXT,
    "callbackInfo" TEXT NOT NULL,
    "status" "QrestoPaymentAttemptStatus" NOT NULL DEFAULT 'PENDING',
    "gatewayResponse" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "qresto_payment_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qresto_staff_accounts" (
    "id" UUID NOT NULL,
    "restaurantId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "QrestoStaffRole" NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "qresto_staff_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "qresto_restaurants_slug_key" ON "qresto_restaurants"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "qresto_restaurants_providerId_key" ON "qresto_restaurants"("providerId");

-- CreateIndex
CREATE INDEX "qresto_categories_restaurantId_position_idx" ON "qresto_categories"("restaurantId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "qresto_categories_restaurantId_name_key" ON "qresto_categories"("restaurantId", "name");

-- CreateIndex
CREATE INDEX "qresto_dishes_restaurantId_idx" ON "qresto_dishes"("restaurantId");

-- CreateIndex
CREATE INDEX "qresto_dishes_categoryId_idx" ON "qresto_dishes"("categoryId");

-- CreateIndex
CREATE UNIQUE INDEX "qresto_tables_restaurantId_tableNumber_key" ON "qresto_tables"("restaurantId", "tableNumber");

-- CreateIndex
CREATE INDEX "qresto_table_sessions_restaurantId_tableNumber_idx" ON "qresto_table_sessions"("restaurantId", "tableNumber");

-- CreateIndex
CREATE INDEX "qresto_table_sessions_restaurantId_status_idx" ON "qresto_table_sessions"("restaurantId", "status");

-- CreateIndex
CREATE INDEX "qresto_orders_restaurantId_status_createdAt_idx" ON "qresto_orders"("restaurantId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "qresto_orders_sessionId_idx" ON "qresto_orders"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "qresto_orders_restaurantId_orderNumber_key" ON "qresto_orders"("restaurantId", "orderNumber");

-- CreateIndex
CREATE UNIQUE INDEX "qresto_payments_sessionId_key" ON "qresto_payments"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "qresto_payments_reference_key" ON "qresto_payments"("reference");

-- CreateIndex
CREATE INDEX "qresto_payments_restaurantId_paidAt_idx" ON "qresto_payments"("restaurantId", "paidAt");

-- CreateIndex
CREATE UNIQUE INDEX "qresto_payment_attempts_reference_key" ON "qresto_payment_attempts"("reference");

-- CreateIndex
CREATE INDEX "qresto_payment_attempts_restaurantId_sessionId_status_idx" ON "qresto_payment_attempts"("restaurantId", "sessionId", "status");

-- CreateIndex
CREATE INDEX "qresto_payment_attempts_callbackInfo_idx" ON "qresto_payment_attempts"("callbackInfo");

-- CreateIndex
CREATE UNIQUE INDEX "qresto_staff_accounts_email_key" ON "qresto_staff_accounts"("email");

-- CreateIndex
CREATE INDEX "qresto_staff_accounts_restaurantId_idx" ON "qresto_staff_accounts"("restaurantId");

-- AddForeignKey
ALTER TABLE "qresto_restaurants" ADD CONSTRAINT "qresto_restaurants_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "providers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qresto_categories" ADD CONSTRAINT "qresto_categories_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "qresto_restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qresto_dishes" ADD CONSTRAINT "qresto_dishes_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "qresto_restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qresto_dishes" ADD CONSTRAINT "qresto_dishes_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "qresto_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qresto_tables" ADD CONSTRAINT "qresto_tables_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "qresto_restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qresto_table_sessions" ADD CONSTRAINT "qresto_table_sessions_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "qresto_restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qresto_orders" ADD CONSTRAINT "qresto_orders_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "qresto_restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qresto_orders" ADD CONSTRAINT "qresto_orders_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "qresto_table_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qresto_payments" ADD CONSTRAINT "qresto_payments_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "qresto_restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qresto_payments" ADD CONSTRAINT "qresto_payments_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "qresto_table_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qresto_payment_attempts" ADD CONSTRAINT "qresto_payment_attempts_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "qresto_restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qresto_payment_attempts" ADD CONSTRAINT "qresto_payment_attempts_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "qresto_table_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qresto_staff_accounts" ADD CONSTRAINT "qresto_staff_accounts_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "qresto_restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

