-- Séquence dédiée aux numéros de commande Bons plans (ORD-remplacée par
-- BP-YYYYMM-NNNNN) — jamais la même séquence que order_number_seq, pour
-- rester lisible et distincte à l'audit (bon_plan_orders est une table
-- séparée, voir docs/les-bons-plans.md §4.1).
CREATE SEQUENCE "bon_plan_order_number_seq" AS BIGINT MINVALUE 1 NO CYCLE;
