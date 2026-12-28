-- Un plat supprimé pendant un paiement en cours ne doit jamais faire échouer
-- l'insertion de la ligne de commande figée (revue post-implémentation
-- §4.2) : bon_plan_order_lines.mealId reste informatif, jamais une relation
-- contrainte au niveau base — toujours lire mealNameSnapshot/unitPrice.
ALTER TABLE "bon_plan_order_lines" DROP CONSTRAINT "bon_plan_order_lines_mealId_fkey";
