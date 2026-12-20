-- Refuse silent rounding of financial values if an earlier local deployment
-- inserted fractional or out-of-range values. Existing subscription tables are unchanged.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM juna_offers WHERE price <> trunc(price) OR price <= 0 OR price > 2147483647)
    OR EXISTS (SELECT 1 FROM juna_checkouts WHERE amount <> trunc(amount) OR amount <= 0 OR amount > 2147483647)
    OR EXISTS (SELECT 1 FROM payout_orders WHERE amount <> trunc(amount) OR amount < 0 OR amount > 2147483647)
  THEN RAISE EXCEPTION 'Juna financial values require exact, valid integer XOF amounts before migration'; END IF;
END $$;
ALTER TABLE juna_offers ALTER COLUMN price TYPE INTEGER USING price::INTEGER,
  ALTER COLUMN "isActive" SET DEFAULT false;
-- Existing empty active drafts must not become sellable on deployment.
UPDATE juna_offers o SET "isActive" = false
WHERE NOT EXISTS (SELECT 1 FROM juna_offer_items i WHERE i."offerId" = o.id);
ALTER TABLE juna_checkouts ALTER COLUMN amount TYPE INTEGER USING amount::INTEGER,
  ADD COLUMN "offerNameSnapshot" TEXT,
  ADD COLUMN "mealTypeSnapshot" "MealType",
  ADD COLUMN "itemsSnapshot" JSONB;
ALTER TABLE payout_orders ALTER COLUMN amount TYPE INTEGER USING amount::INTEGER;
ALTER TABLE orders
  ADD COLUMN "junaProviderIdSnapshot" UUID,
  ADD COLUMN "junaProviderNameSnapshot" TEXT,
  ADD COLUMN "mealContentSnapshot" JSONB,
  ADD COLUMN "mealUnitPriceSnapshot" INTEGER,
  ADD COLUMN "junaCommissionAmount" INTEGER,
  ADD COLUMN "junaQuantity" INTEGER,
  ADD COLUMN "junaClientRequestId" UUID;
CREATE UNIQUE INDEX "orders_userId_junaClientRequestId_key" ON orders("userId", "junaClientRequestId");
CREATE INDEX "orders_junaProviderIdSnapshot_idx" ON orders("junaProviderIdSnapshot");
