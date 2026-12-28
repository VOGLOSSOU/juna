# Filtres du catalogue Bons plans

`GET /api/v1/bons-plans` reste public. Aucun changement de schéma ou de paiement.

Les anciens appels sans critères supplémentaires conservent leur réponse groupée par restaurant et leur pagination par restaurant.

La nouvelle vue mobile envoie `view=meals` pour obtenir une liste globalement triée de plats. `items` conserve la forme `{ provider, meals }`, avec un seul plat par entrée. `total`, `limit` et `totalPages` concernent alors les plats.

Paramètres combinables :

- `cityId` : UUID de la ville sélectionnée.
- `search` : nom du plat ou du restaurant, sans distinction de casse, 100 caractères maximum. `%` et `_` restent des caractères littéraux.
- `sort` : `recent` (par défaut), `oldest`, `price_asc`, `price_desc`.
- `deliveryMethod` : `DELIVERY` ou `PICKUP`. Omettre pour tous les modes.
- `page`, `limit` : pagination serveur, limite maximale 50.

La sélection des trois derniers plats principaux actifs de chaque restaurant approuvé précède la recherche : une recherche ne fait jamais réapparaître un quatrième ancien plat. Le tri précède la pagination, sur toute la sélection. La date de création détermine la récence ; modifier un prix ne fait pas remonter un plat.

Le prix de comparaison est le prix fixe, le minimum des variantes ou le minimum du montant libre. Un prix absent est placé en fin de liste. L'affichage des variantes reste « À partir de » ; une fourchette reste visible comme telle.

Les filtres ne modifient ni les droits de commande, ni les devis, ni les commissions. Les modes de réception proviennent du restaurant.

Déployer le backend avant de tester cette nouvelle version mobile contre la production : l'ancienne validation stricte refuse les nouveaux paramètres. Aucun changement de base de données n'est nécessaire.
