-- AlterTable: idempotency token for order creation retries (QrestoOrder)
ALTER TABLE "qresto_orders" ADD COLUMN "clientRequestId" UUID;
CREATE UNIQUE INDEX "qresto_orders_restaurantId_clientRequestId_key" ON "qresto_orders"("restaurantId", "clientRequestId");
