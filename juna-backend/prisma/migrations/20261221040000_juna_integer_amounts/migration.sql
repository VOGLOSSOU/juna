-- Le Juna stocke tous ses montants en francs CFA entiers. Ces colonnes sont
-- partagées avec les abonnements (encore en Float) : la contrainte ne porte
-- que sur les lignes Juna, jamais sur l'historique des abonnements — cette
-- migration ne touche, ne lit ni n'arrondit aucune donnée existante.
ALTER TABLE "orders" ADD CONSTRAINT "juna_order_amounts_are_whole_fcfa"
  CHECK ("junaPurchaseId" IS NULL OR ("amount" = floor("amount") AND "providerAmount" = floor("providerAmount")));
ALTER TABLE "payments" ADD CONSTRAINT "juna_payment_amount_is_whole_fcfa"
  CHECK ("junaCheckoutId" IS NULL OR "amount" = floor("amount"));
ALTER TABLE "payouts" ADD CONSTRAINT "juna_payout_amount_is_whole_fcfa"
  CHECK ("orderId" IS NOT NULL OR "amount" = floor("amount"));
