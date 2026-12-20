BEGIN;
-- Initialize above all existing numeric suffixes, not above a row count.
-- Lock against concurrent inserts while the initial high-water mark is read.
LOCK TABLE "orders" IN SHARE ROW EXCLUSIVE MODE;
CREATE SEQUENCE "order_number_seq" AS BIGINT MINVALUE 1 NO CYCLE;
SELECT setval(
  'order_number_seq'::regclass,
  GREATEST(COALESCE(MAX(substring("orderNumber" FROM '^ORD-[0-9]{6}-([0-9]+)$')::bigint), 0), 1),
  COALESCE(MAX(substring("orderNumber" FROM '^ORD-[0-9]{6}-([0-9]+)$')::bigint), 0) > 0
) FROM "orders";

ALTER TABLE "orders" ADD COLUMN "junaRequestSnapshot" JSONB;
-- Backfill only when the original intent is still unambiguously available.
-- If mealId was already erased, keep NULL for explicit manual verification.
UPDATE "orders" SET "junaRequestSnapshot" = jsonb_build_object(
  'version', 1,
  'junaPurchaseId', "junaPurchaseId"::text,
  'mealId', "mealId"::text,
  'quantity', "junaQuantity",
  'deliveryMethod', "deliveryMethod"::text,
  'deliveryAddress', NULLIF(btrim("deliveryAddress"), ''),
  'deliveryCity', NULLIF(btrim("deliveryCity"), ''),
  'pickupLocation', NULLIF(btrim("pickupLocation"), '')
)
WHERE "junaPurchaseId" IS NOT NULL AND "mealId" IS NOT NULL AND "junaQuantity" > 0;
COMMIT;
