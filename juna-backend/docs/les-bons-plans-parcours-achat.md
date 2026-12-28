# Bons plans : parcours d'achat de référence web et mobile

Décision validée le 28 décembre 2026. Le web est réalisé en premier. Le mobile
reprendra ce même parcours lors de sa prochaine vague d'implémentation.

## 1. Composer le repas

- Grande photo, nom du plat, restaurant, description lisible et prix.
- Une seule page centrée sur le repas, sans formulaire de livraison.
- Les éléments déjà inclus sont clairement distingués des ajouts payants.
- Sections repliables Entrées, Desserts et Boissons / Jus, ouvertes au départ.
- Prix et bouton Ajouter pour chaque article ; boutons moins/quantité/plus
  lorsqu'il est sélectionné. Tous les ajouts restent facultatifs.
- Une variante obligatoire ou un montant libre autorisé se choisit au niveau
  de l'article concerné. Aucun montant n'est arrondi silencieusement.
- Note facultative au restaurant, puis quantité du plat principal, de 1 à 10.
- Les quantités sont indépendantes : deux plats et un jus signifient bien deux
  plats et un jus, pas deux jus. Au plus 20 lignes, chacune limitée à 10 unités.
- Bouton fixe en bas : « Continuer · total F », protégé des zones système et
  sans masquer les derniers champs. Le total vient du serveur.
- Ne pas afficher d'action décorative sans fonctionnalité réelle.

Les deux captures de `page-detail-achat-bon-plan/` servent de référence de
lisibilité et de hiérarchie. Le logo, la typographie et les couleurs restent
ceux de Juna Eats ; les visuels GOZEM ne sont pas intégrés aux pages.

## 2. Choisir la réception

- Le client se connecte si nécessaire, en conservant sa sélection visiteur.
- Recharger les capacités réelles du restaurant : retrait, livraison, ou les deux.
- Ne proposer que les modes acceptés ; aucune adresse fictive ou livraison
  supposée pour obtenir un prix.
- Collecter l'adresse seulement si le client choisit la livraison. La précision
  de retrait est facultative. La livraison s'organise avec le restaurant : aucun
  tarif supplémentaire ou service logistique Juna n'est inventé ici.
- Montrer le récapitulatif, les options, la note et le total vérifié.
- Si les prix ont changé depuis la composition, signaler le changement et
  présenter le nouveau total avant que le client continue.
- Bouton « Passer au paiement · total F » et lien « Modifier mon repas ».

## 3. Payer et suivre

- Conserver le paiement Mobile Money existant et ses protections : intention
  persistée par compte avant tout appel, jeton stable, montant attendu, reprise
  après rechargement et séparation des résultats incertains et des refus.
- Une intention soumise non résolue prend priorité sur un nouveau panier :
  retourner à son suivi, sans ouvrir un second débit.
- Une confirmation financière FAILED permet de revenir explicitement à la
  composition. Un timeout ou une réclamation ne permet pas de faire cela.
- Aucun changement des commissions, remboursements, règlements ni règles de
  confirmation de réception. Pas de paiement en espèces.

## 4. Contrat API

Nouvelle route additive : `POST /api/v1/bons-plans/preview`, publique.

```json
{
  "providerId": "UUID du restaurant",
  "lines": [
    { "role": "MAIN", "mealId": "UUID du plat", "quantity": 1 }
  ]
}
```

Les lignes acceptent aussi `pricingId` ou `freeAmount` selon leur mode de prix.
La réponse contient `providerId`, les lignes résolues, `totalAmount`,
`commissionAmount` et `netAmount`. Elle n'expose pas le profil privé du
restaurant, ne réserve rien, n'enregistre pas de commande et n'appelle jamais
FeexPay. Aucun champ de paiement, d'adresse ou de note n'est accepté.

Le calcul est partagé avec celui des devis finaux et paiements. La validation
des catégories, de la disponibilité, du restaurant, des variantes et des
montants reste identique. Les quotas API existants s'appliquent.

`POST /bons-plans/quotes` reste authentifié avec un vrai `deliveryMethod` et
une adresse obligatoire en livraison. `POST /bons-plans/checkouts` conserve
ce contrat strict et `expectedTotalAmount`. L'aperçu public ne constitue pas
une autorisation de paiement ni une réservation de prix.

## 5. Stockage et déploiement

- La sélection avant réception est distincte de l'intention de paiement.
- Sélection et devis sont séparés par compte ; une sélection visiteur peut
  être adoptée une fois à la connexion. Les intentions ne sont jamais partagées.
- Les réponses périmées ne doivent pas modifier un total après changement de
  quantité ou de compte. Un stockage défaillant bloque la transition concernée.
- Déployer le backend ajoutant `/preview` avant le web qui l'utilise. Aucune
  migration de base de données n'est nécessaire pour cette évolution.
- Pour le mobile : reproduire ces trois étapes, les sections facultatives,
  les contrôles de quantité et le bouton bas, avec les mêmes contrats API et
  protections de reprise. Le présent document n'annonce pas leur réalisation.

## 6. Recette

Tester : plat seul, ajouts, variantes, montant libre, quantités indépendantes,
visiteur puis connexion, livraison seule, retrait seul, double mode, adresse
requise uniquement en livraison, prix modifié entre étapes, article devenu
indisponible, stockage refusé et paiement déjà en cours.

Vérifier aussi les écrans étroits, les textes longs, le clavier et les lecteurs
d'écran. Les contrôles automatisés et la recette navigateur utilisent des
paiements simulés. Aucune transaction réelle nécessaire à la recette visuelle.
