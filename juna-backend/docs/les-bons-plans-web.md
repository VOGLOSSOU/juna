# Les Bons plans - plan d'implémentation web (juna-web)

## Statut

Le backend "Les Bons plans" est implémenté, revu (7 + 3 correctifs vérifiés),
testé (296 tests du projet verts, `tsc` propre, plus trois scénarios de
revue vérifiés). Le déploiement en production, migrations comprises, est
indiqué par le porteur du projet ; ce plan ne constitue pas une vérification
indépendante de cet environnement. Ce document couvre la suite : l'implémentation web, côté resto et
côté client, sur le dépôt `juna-web` (Next.js). Le panel admin (`juna-Admin`)
et le mobile (`juna-App`) sont volontairement hors périmètre de ce document -
traités dans des vagues séparées, après validation de ce round.

## Décisions prises avant de démarrer

- **Catalogue client** : nouvelle page dédiée `/bons-plans` (comme `/juna`),
  pas une section ajoutée à `/explorer`. Lien ajouté à la navigation
  principale.
- **Panel admin** : hors périmètre pour l'instant. L'admin confirme
  remboursements et déclenche les lots de versement via l'API directement en
  attendant une vague dédiée au panel.
- **Catégorie de plat côté resto** : le formulaire existant de gestion des
  plats reçoit juste le sélecteur de catégorie (Entrée/Plat principal/
  Dessert/Boisson), avec la compatibilité du moment « À tout moment » déjà
  exposé par le backend. Pas de nouvel éditeur de compositions côté resto.

## Modèle de référence : "Le Juna"

Juna-web a déjà un produit très proche ("Le Juna" : achat d'un pass, commande
d'un plat chez un resto, suivi, réclamation, versement resto) entièrement
construit avec les mêmes briques que celles dont Les Bons plans ont besoin.
L'implémentation ci-dessous **réutilise les conventions et utilitaires
existants en les adaptant au contrat Bons plans**. Elle ne copie pas les
verbes HTTP, les statuts ou les règles métier du pass sans vérification :

| Besoin | Référence Le Juna (à adapter) | Nouveau fichier Bons plans |
|---|---|---|
| Client API typé | `lib/api/juna.ts` | `lib/api/bon-plan.ts` |
| Types | `types/index.ts` (section LE JUNA) | même fichier, section LES BONS PLANS |
| Intention de paiement persistée (reprise après rechargement) | `lib/utils/session-intent.ts` (réutilisé avec gestion des erreurs de stockage si nécessaire) | - |
| Jeton d'idempotence client | `lib/utils/request-id.ts` (déjà générique) | - |
| Gestion des réclamations actives | `lib/utils/juna-claims.ts` | `lib/utils/bon-plan-claims.ts` |
| Liste commandes resto + action Accepter | `app/(main)/dashboard/juna-orders/page.tsx` | `app/(main)/dashboard/bon-plan-orders/page.tsx` |
| Détail commande resto (Accepter/Refuser) | `app/(main)/dashboard/juna-orders/[id]/page.tsx` | `app/(main)/dashboard/bon-plan-orders/[id]/page.tsx` |
| Onglets de versement | `app/(main)/dashboard/payouts/page.tsx` (déjà en onglets SUBSCRIPTION/JUNA) | même fichier + onglet BON_PLAN |
| Détail d'un lot de versement | `app/(main)/dashboard/payouts/juna/[id]/page.tsx` | `app/(main)/dashboard/payouts/bon-plans/[id]/page.tsx` |
| Paiement (machine à états form→processing→confirmed/failed) | `app/(main)/juna/checkout/_juna-checkout-client.tsx` | `app/(main)/bons-plans/checkout/_bons-plans-checkout-client.tsx` |
| Écran de confirmation | `app/(main)/juna/checkout/confirmation/page.tsx` | `app/(main)/bons-plans/checkout/confirmation/page.tsx` |
| Liste "mes commandes" | `app/(main)/profile/juna/page.tsx` | `app/(main)/profile/bons-plans/page.tsx` |
| Détail commande client + réclamation inline | `app/(main)/profile/juna/orders/[id]/page.tsx` | `app/(main)/profile/bons-plans/[id]/page.tsx` |

Important : les routes backend Bons plans (`/bons-plans/...`) sont **séparées**
des routes Juna et du ticket générique (`/tickets`) - donc pas de réutilisation
de `lib/api/tickets.ts` pour les réclamations Bons plans, qui ont leur propre
client API (`createBonPlanTicket`, etc., dans `lib/api/bon-plan.ts`) sur leurs
propres routes (`/bons-plans/orders/:id/tickets`, `/bons-plans/tickets/me`,
`/bons-plans/tickets/:id`).

## Partie A - Fondations partagées (à faire en premier)

1. **`types/index.ts`** - nouvelle section LES BONS PLANS : `BonPlanMeal`,
   `BonPlanCatalogueProvider`, `BonPlanCatalogueEntry`, `BonPlanLine` (role,
   mealId, pricingId?, freeAmount?, quantity), `BonPlanQuote`
   (totalAmount/commissionAmount/netAmount/lignes résolues), `BonPlanOrder`
   (statuts PAID/ACCEPTED/REFUSED/COMPLETED/REFUND_PENDING/REFUNDED,
   deliveryMethod, lignes, payoutBlockedAt), `BonPlanCheckoutResult`,
   `BonPlanPayoutLot`/`BonPlanPayoutLotDetail`, `BonPlanRefund`,
   `BonPlanTicket`.
2. **`lib/api/bon-plan.ts`** - une fonction par route déjà posée côté backend
   (`juna-backend/src/routes/bon-plan.routes.ts`) :
   - Public : `getBonPlanCatalogue(cityId?, page, limit)`,
     `getBonPlanMeal(mealId)`.
   - Client authentifié : `quoteBonPlan(composition)`,
     `createBonPlanCheckout(payload)` - payload inclut `clientRequestId` et
     **`expectedTotalAmount`, obligatoire**, repris du dernier devis affiché -
     `getBonPlanCheckoutStatus(checkoutId)`, `getMyBonPlanOrders()`,
     `getBonPlanOrder(id)`, `confirmBonPlanOrderReceived(id)`,
     `createBonPlanTicket(orderId, payload)`, `getMyBonPlanTickets(params?)`,
     `getBonPlanTicketById(id)`.
   - Resto : `getProviderBonPlanOrders()`, `acceptBonPlanOrder(id)`,
     `refuseBonPlanOrder(id, reason?)`, `getMyBonPlanPayoutLots(page, limit)`,
     `getMyBonPlanPayoutLot(id)`.
3. **`lib/utils/bon-plan-claims.ts`** - copie adaptée de `juna-claims.ts` sur
   le type `BonPlanTicket`.
4. **Navigation** - ajouter l'entrée "Les Bons plans" (`/bons-plans`) dans
   `components/layout/navbar.tsx` et le footer, sans remplacer Le Juna comme
   offre principale. Ajouter les accès « Mes commandes Bons plans » dans le
   profil client et « Commandes Bons plans » dans la navigation du dashboard
   prestataire. Vérifier aussi leur accès sur mobile web.

## Partie B - Côté resto (dashboard)

5. **`app/(main)/dashboard/meals/page.tsx`** - ajouter le sélecteur
   "Catégorie" (optionnel : un plat sans catégorie reste vendable ailleurs,
   juste invisible aux Bons plans) au formulaire existant, même style que le
   `<select>` mealType déjà présent. Prévoir une valeur « Non classé » et
   envoyer `category: null` pour effacer une catégorie, tout en conservant
   la valeur existante lors d'une modification sans changement de catégorie.
   Afficher clairement qu'un article non classé n'apparaît pas aux Bons plans.
   Ajouter également `ANYTIME` (« À tout moment ») aux types `MealType` et
   aux libellés concernés dans le web. La catégorie reste indépendante du
   moment du repas. Adapter tous les mappings typés concernés sans modifier
   les règles des abonnements ou des pass.
6. **`app/(main)/dashboard/bon-plan-orders/page.tsx`** (nouveau) - liste +
   filtres par statut + Accepter inline.
7. **`app/(main)/dashboard/bon-plan-orders/[id]/page.tsx`** (nouveau) -
   détail (lignes, montants, client, livraison), Accepter/Refuser (avec
   motif).
8. **`app/(main)/dashboard/payouts/page.tsx`** - ajouter l'onglet `'BON_PLAN'`.
9. **`app/(main)/dashboard/payouts/bon-plans/[id]/page.tsx`** (nouveau) -
   détail d'un lot de versement.

## Partie C - Côté client

10. **`app/(main)/bons-plans/page.tsx` + `_bons-plans-client.tsx`** (nouveau)
    - catalogue public, grille par resto (top-3 plats principaux), pagination.
    La pagination backend porte sur les restaurants, avec jusqu'à trois plats
    par entrée. Au changement de ville, réinitialiser les résultats et la
    page, puis ignorer les réponses tardives de l'ancienne ville.
11. **`app/(main)/bons-plans/[mealId]/page.tsx` + `_bons-plans-meal-client.tsx`**
    (nouveau) - détail du plat principal + ajouts du même resto (entrée/
    dessert/boisson) + quantité/variante/montant libre selon le mode de prix
    + mode de réception autorisé et adresse si nécessaire. Tous les ajouts
    sont facultatifs : le plat principal seul doit être commandable.
    Distinguer les éléments déjà inclus des suppléments payants.
    Pour un client connecté, appeler `quoteBonPlan` lorsque la composition
    est complète, après une courte temporisation des saisies. Seul le devis
    serveur fait autorité ; aucun calcul client ne devient un montant payable.
    Les garanties de concurrence et le parcours visiteur sont détaillés plus bas.
12. **`app/(main)/bons-plans/checkout/page.tsx` + `_bons-plans-checkout-client.tsx`**
    (nouveau) - états formulaire, soumission, paiement en cours ou résultat
    incertain, confirmé, et échec financier confirmé. Le payload envoie
    `expectedTotalAmount` depuis le dernier devis affiché et confirmé.
    Persister l'intention exacte avant le premier appel réseau, puis appliquer
    les règles de reprise et de changement de prix ci-dessous. Ne pas fusionner
    timeout réseau et paiement refusé.
13. **`app/(main)/bons-plans/checkout/confirmation/page.tsx`** (nouveau) -
    écran de succès, lien vers le suivi de commande.
14. **`app/(main)/profile/bons-plans/page.tsx`** (nouveau) - liste "mes
    commandes Bons plans".
15. **`app/(main)/profile/bons-plans/[id]/page.tsx`** (nouveau) - détail +
    "Confirmer la réception" + réclamation inline (bloquée si
    `canReportNewIssue` est faux, ou si la commande est déjà
    `REFUND_PENDING`/`REFUNDED`).

## Contrats API à respecter

- `POST /bons-plans/orders/:id/accept` et `POST /bons-plans/orders/:id/refuse` :
  contrairement au client API Juna actuel, ne pas utiliser `PUT`.
- `POST /bons-plans/orders/:id/confirm-received` est une action du **client
  propriétaire**. Le restaurant ne peut pas confirmer la réception à sa place.
- Le catalogue et le détail sont publics ; `/bons-plans/quotes` et les routes
  de commande/paiement exigent une authentification.
- En livraison, le devis exige déjà `deliveryAddress`. Collecter cette adresse
  avant de demander un devis complet ; ne pas envoyer une adresse fictive.
- Les modes disponibles viennent de `acceptsDelivery` / `acceptsPickup` du
  restaurant. En cas d'échec de chargement, afficher Réessayer, sans inventer
  de mode. Ne pas facturer de livraison ni promettre sa prise en charge par Juna.
- Les listes de commandes client/resto actuelles renvoient des tableaux sans
  pagination serveur. Les filtres de ces écrans restent locaux dans cette vague ;
  ne pas inventer de paramètres de filtrage que le backend ignore.
- Afficher les lignes historiques à partir des snapshots. `mealId` est
  informatif : un article supprimé ne doit pas casser le suivi ni le reçu.
- Ne pas importer les règles des pass : aucun crédit à afficher ou restituer,
  aucune auto-réception huit heures et aucune annulation libre après paiement.
- Pour le client, afficher le total payé et le suivi de remboursement lorsqu'il
  existe. Pour le resto, distinguer total articles, commission de 5 % et net
  dû. Un remboursement ouvert n'est pas un remboursement déjà effectué ; un
  lot constitué ou déclenché n'est pas encore un règlement confirmé.

## Parcours visiteur et devis

1. Un visiteur peut consulter le catalogue, le détail et préparer un panier.
   Conserver ce brouillon pendant la connexion et prévoir le retour à la page
   du plat. Le brouillon visiteur n'est pas une intention de paiement soumise.
2. Après connexion, vérifier le catalogue et les capacités de réception,
   collecter les champs requis, puis obtenir un devis authentifié. Ne pas
   réutiliser un devis appartenant à un autre compte.
3. Toute modification des lignes, quantités, variantes, montants libres ou
   conditions de réception invalide le devis précédent immédiatement.
4. Versionner la composition ou utiliser `createRequestGuard` : seule une
   réponse correspondant au brouillon courant peut mettre à jour le devis.
   Un échec tardif ne doit pas effacer un devis plus récent non plus.
5. Désactiver le passage au paiement si le devis est périmé, en cours, en erreur
   ou si une valeur requise manque. Afficher les erreurs de montant libre dans
   le formulaire ; respecter les plafonds backend (20 lignes, 10 unités par
   ligne, note de 500 caractères et montants entiers XOF).
6. Avant la soumission, présenter le récapitulatif exact du devis, les inclus,
   les suppléments, le mode de réception et la note. Aucun supplément précoché.

## Persistance et reprise du paiement

Séparer deux objets : **brouillon modifiable** et **intention soumise figée**.

L'intention contient au minimum :

- une version de format et `ownerId` ; une clé de stockage propre au compte ;
- `clientRequestId`, créé une seule fois pour cette intention ;
- le payload exact : restaurant, lignes avec rôle/quantité/variante ou montant
  libre, réception/adresse, note, `expectedTotalAmount`, téléphone et opérateur ;
- un indicateur `submitted`, enregistré **avant** l'appel réseau ;
- `checkoutId` et les identifiants connus dès leur réception ;
- les informations d'affichage utiles, afin de ne pas dépendre du catalogue
  pour montrer le montant ou le nom du plat pendant le suivi.

Réutiliser `session-intent.ts` avec des clés propres au compte. Son écriture
actuelle masque les erreurs de stockage : prévoir un adaptateur ou une
évolution compatible pour détecter un échec, sans casser les usages Juna. Une réponse
lente d'un ancien compte ne doit ni écrire l'état du nouveau compte ni effacer
son intention. Valider le format relu et gérer un stockage indisponible : ne
pas prétendre garantir la reprise après rechargement si l'écriture a échoué.

Au chargement du checkout :

1. Attendre de connaître le compte puis rechercher son intention persistée.
2. Si `checkoutId` existe, consulter son statut sans créer un nouveau checkout.
3. Si la soumission a commencé mais que sa réponse est perdue, rejouer le
   **même payload avec le même jeton**. Ne pas reconstituer les lignes à partir
   du catalogue actuel et ne pas générer de nouvelle clé.
4. Résoudre cette intention avant de dépendre d'un plat encore actif ou même
   encore présent. Une désactivation ou suppression ne doit pas empêcher la
   récupération d'une commande déjà payée.
5. Une nouvelle composition reste un brouillon distinct. Elle ne remplace pas
   silencieusement une intention dont le résultat financier est inconnu.

Une déconnexion ne transforme pas un paiement en échec et n'autorise pas un
nouveau débit. Le suivi reprend après reconnexion au compte propriétaire.
Arrêter les timers de polling au démontage/changement de compte et empêcher
les appels de suivi simultanés inutiles.

## Erreurs, changement de prix et nouvelles tentatives

- Un timeout, une panne réseau, un 5xx ou une erreur inconnue après soumission
  donnent un état **« Vérification du paiement »**. Conserver l'intention.
- La fin d'un délai de polling ne prouve pas un échec. Proposer Vérifier à
  nouveau et l'accès aux commandes, sans lancer un autre paiement.
- `BON_PLAN_CHECKOUT_REQUEST_CONFLICT` indique une intention différente ;
  il ne prouve jamais qu'aucun checkout ou paiement n'existe déjà.
- Sur `BON_PLAN_QUOTE_PRICE_CHANGED`, afficher un message explicite. Pour une
  première demande dont le refus avant initiation est établi, revenir au
  brouillon, demander un devis frais et faire confirmer le montant.
- Si une intention avait déjà été soumise, déterminer d'abord son état via
  `checkoutId` ou le rejeu exact conservé. Ne pas remplacer son montant figé
  ni ouvrir un second checkout tant qu'un paiement reste en cours/incertain.
- Une nouvelle tentative financière n'est proposée qu'après refus certain,
  sans état en revue ou ambigu. Elle doit suivre le contrat backend et le
  montant explicitement confirmé. Un simple code HTTP 4xx ne suffit pas à
  autoriser l'effacement d'une intention.
- Seul un vrai HTTP 404 correspond à une ressource introuvable. Toute autre
  panne de lecture affiche une erreur avec Réessayer.

## Actualisation, actions et réclamations

- Détails client et resto et liste des commandes resto : actualisation au
  retour d'onglet et bouton manuel. Actualiser aussi les listes client lorsque
  nécessaire pour retrouver les nouveaux statuts.
- Réutiliser `createRequestGuard` : une ancienne lecture ne doit jamais
  écraser une lecture plus récente ni une action réussie.
- Après Accepter, Refuser, Confirmer la réception ou créer une réclamation,
  invalider les lectures antérieures et réinitialiser les indicateurs de
  rafraîchissement concernés. Désactiver les doubles actions en cours.
- Une réclamation active (`OPEN`, `IN_PROGRESS`, `ESCALATED`) se distingue de
  l'historique résolu/fermé. L'historique seul ne bloque pas un nouveau signalement.
- Ne proposer la confirmation que sur une commande acceptée sans réclamation
  active. Le serveur reste l'autorité finale en cas de changement concurrent.
- Ne pas confondre absence de réclamation active et absence de blocage de
  règlement : afficher l'état de `payoutBlockedAt` pour les vues concernées.
- Une commande `REFUND_PENDING` ou `REFUNDED` ne propose pas une nouvelle
  réclamation, conformément au contrat actuel ; afficher son suivi existant.

## Vérification prévue et critères d'acceptation

Contrôles automatiques dans `juna-web` :

- TypeScript, ESLint, tests existants et `npm run build`.
- Tests du vrai client API : verbes, chemins, enveloppes, `expectedTotalAmount`,
  variantes et montants libres correctement transmis, routes de tickets séparées.
- Tests des pages/actions et non seulement de helpers reproduisant leur logique :
  rechargement après réponse perdue, reprise du même jeton, changement de compte,
  aucune fuite d'intention et aucune reprise avec un autre compte.
- Paiement en cours lorsque le catalogue devient indisponible ; aucune nouvelle
  initiation à la place de la vérification du paiement existant.
- Devis retournés dans le désordre, changement de ville pendant pagination,
  nouvelle action suivie d'une ancienne lecture et rafraîchissement débloqué.
- Prix modifié entre devis et paiement : nouveau montant à confirmer, jamais
  un débit silencieux. Prix modifié dans un brouillon pendant un paiement
  incertain : ancienne intention conservée et aucun second checkout.
- Échec certain distinct du timeout/5xx et du conflit d'intention ; fin du
  polling sans faux échec ni bouton invitant à un double paiement.
- Catégorie conservée/modifiée/effacée, libellé ANYTIME, plat principal seul,
  ajouts facultatifs, inclus non refacturés et modes de réception réels.
- Réclamation active puis résolue/rouverte, statut de remboursement et lots
  manuels/déclenchés/réussis correctement présentés.

Recette de navigation et d'affichage :

- Visiteur : catalogue → détail → panier → connexion → retour au panier → devis.
- Client : plat seul puis avec ajouts → devis → paiement → confirmation → suivi.
- Réclamation : commande acceptée → signalement → blocage visible → résolution.
- Resto : catégoriser → consulter → accepter/refuser ; **réception confirmée par
  le client** → consultation du lot après constitution/règlement par l'admin.
- Refus d'une commande payée : remboursement à traiter, puis référence et état
  confirmés après action admin. Aucun paiement en espèces proposé.
- Vérifier navigation desktop/mobile, clavier, libellés, formulaires, boutons,
  textes longs et absence de débordement.

Les paiements et emails des tests automatisés sont simulés. Tout essai financier
réel de recette doit être une opération de test explicitement autorisée ; ne
pas créer de débit réel pour simplement vérifier une page.

L'implémentation peut commencer par A, puis B, puis C. La vague web est terminée
quand ces parcours sont vérifiés, que les conventions Bons plans sont respectées
et que les fonctionnalités Juna existantes continuent de fonctionner.

## Évolution validée : séparer composition et réception

Le parcours décrit plus haut est désormais précisé par
[les-bons-plans-parcours-achat.md](les-bons-plans-parcours-achat.md), qui fait
référence pour l'organisation des écrans : composer le repas, choisir la
réception, puis payer. Les exigences d'adresse au devis final et de reprise du
paiement restent inchangées. La première page utilise le nouvel aperçu public
`POST /bons-plans/preview`, sans mode ni adresse fictive. Ce même parcours doit
être repris lors de l'implémentation mobile ultérieure.
