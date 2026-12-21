-- La contrainte initiale ne rejetait que les fractions : en Postgres, NaN et
-- Infinity se comparent "égaux à eux-mêmes" (NaN = NaN est vrai), donc
-- `amount = floor(amount)` les laissait passer, de même qu'un montant négatif.
-- Bornes explicites [0, 2147483647] (même plafond que les validateurs Zod
-- existants) : elles excluent NaN/Infinity sans comparaison spéciale, en plus
-- du signe et des décimales. Toujours scopé aux seules lignes Juna.
ALTER TABLE "orders" DROP CONSTRAINT "juna_order_amounts_are_whole_fcfa";
ALTER TABLE "orders" ADD CONSTRAINT "juna_order_amounts_are_whole_fcfa" CHECK (
  "junaPurchaseId" IS NULL OR (
    "amount" >= 0 AND "amount" <= 2147483647 AND "amount" = floor("amount") AND
    "providerAmount" >= 0 AND "providerAmount" <= 2147483647 AND "providerAmount" = floor("providerAmount")
  )
);
ALTER TABLE "payments" DROP CONSTRAINT "juna_payment_amount_is_whole_fcfa";
ALTER TABLE "payments" ADD CONSTRAINT "juna_payment_amount_is_whole_fcfa" CHECK (
  "junaCheckoutId" IS NULL OR ("amount" >= 0 AND "amount" <= 2147483647 AND "amount" = floor("amount"))
);
ALTER TABLE "payouts" DROP CONSTRAINT "juna_payout_amount_is_whole_fcfa";
ALTER TABLE "payouts" ADD CONSTRAINT "juna_payout_amount_is_whole_fcfa" CHECK (
  "orderId" IS NOT NULL OR ("amount" >= 0 AND "amount" <= 2147483647 AND "amount" = floor("amount"))
);
