# Les Bons plans - achats ponctuels sur Juna Eats

Date : 28 décembre 2026.
Statut : spécification métier et plan technique avant implémentation.
Ordre de réalisation : backend, puis web, puis mobile.

Ce document rassemble les décisions confirmées avec le fondateur, décrit les capacités actuelles du code et propose une implémentation. Une proposition technique ne vaut pas décision métier. Les choix encore ouverts sont regroupés en section 12. La rédaction de ce document ne signifie pas que la fonctionnalité est déjà implémentée.

## 1. Objectif et parcours

Le Juna reste le produit principal de Juna Eats. Les Bons plans permettent de commander et de payer ponctuellement un plat, sans acheter de pass et sans consommer de crédit.

Le restaurant utilise son catalogue habituel : il publie ses articles, leur contenu, leurs prix et leur disponibilité. Il n'a pas à créer ni à renouveler une liste de Bons plans chaque jour.

Le client découvre un plat principal mis en avant, ouvre son détail, choisit son prix ou sa variante lorsque nécessaire et peut commander ce plat seul. Il peut aussi ajouter des entrées, desserts ou boissons du même restaurant, puis une note spéciale. Le serveur valide la composition et recalcule le total avant paiement Mobile Money via FeexPay.

Une commande appartient à un seul restaurant. La réception s'appuie sur les capacités réelles de ce restaurant. Les modalités financières ou opérationnelles de livraison ne sont pas inventées par cette fonctionnalité.

Le terme « Bon plan » désigne cette présentation commerciale. Il n'implique pas automatiquement une réduction : ne pas afficher de faux prix barré, de remise fictive ou de supplément présenté comme offert.

## 2. Règles confirmées

### 2.1 Une sélection dynamique de plats principaux

- Seuls les articles de catégorie **Plat principal** peuvent être mis en avant comme Bons plans.
- Les trois derniers plats principaux publiés et actifs de chaque restaurant éligible constituent sa sélection mise en avant.
- Un restaurant avec un ou deux plats éligibles en présente respectivement un ou deux : aucun remplissage artificiel.
- Publier une boisson, une entrée ou un dessert ne change pas les trois plats principaux sélectionnés.
- Les autres plats principaux actifs restent commandables dans le catalogue du restaurant.
- La sélection n'est pas une liste figée ni une composition créée à part par le restaurant ou l'administration.
- La date de création sert de référence pour « derniers publiés ». Une simple modification de prix ou de texte ne remonte pas un ancien plat dans la sélection.

### 2.2 Un plat principal avec des ajouts facultatifs

- Le client peut commander uniquement le plat principal. Aucun ajout obligatoire.
- Les ajouts proposés proviennent du catalogue du même restaurant et doivent être disponibles.
- Les catégories prévues sont : **Entrée**, **Plat principal**, **Dessert**, **Boisson / Jus**.
- Une boisson ou un dessert ne devient pas un Bon plan autonome dans cette première version.
- Les ajouts ont leur propre quantité et leur propre prix.
- Une note spéciale facultative accompagne la commande. Elle ne permet pas de modifier le prix, d'obtenir gratuitement un supplément ni de contourner une indisponibilité.
- Les quantités multiples et leurs plafonds doivent être définis au niveau de la validation serveur et exposés aux interfaces.

### 2.3 Prix proposés par le restaurant

Trois possibilités sont conservées :

| Mode | Choix du client | Validation serveur |
| --- | --- | --- |
| Prix fixe | Accepter le prix affiché | Lire le prix courant en base |
| Variantes | Choisir une portion ou une formule tarifée | Vérifier la variante et lire son prix en base |
| Montant libre encadré | Saisir un montant si le restaurant propose ce mode | Exiger un montant entier entre les bornes définies par le restaurant |

Le montant libre est une possibilité explicitement proposée par le restaurant, pas une négociation disponible sur tous les plats. La description ou la note tarifaire explique ce que le montant représente. Aucune portion fictive ne doit être déduite automatiquement du montant.

Le même contrôle s'applique aux articles ajoutés s'ils proposent plusieurs variantes ou un montant encadré. Le prix exact de chaque ligne doit être résolu avant paiement.

### 2.4 Commission et règlement

- Le client paie Juna Eats via la plateforme.
- Commission Juna : **5 % du total des articles**, ajouts compris.
- Net restaurant : total des articles moins la commission.
- Exemple : plat à 3 000 F et jus supplémentaire à 500 F, total 3 500 F, commission 175 F, net restaurant 3 325 F.
- Le règlement intervient après réception confirmée, sous réserve des vérifications et blocages applicables.
- Le règlement est administré comme pour Le Juna : déclenchement FeexPay par un admin ou enregistrement d'un virement externe déjà effectué.
- Aucun envoi automatique chaque soir n'est promis par cette spécification.
- Les frais ou modalités de livraison restent un sujet distinct : ne pas leur appliquer implicitement la règle des articles et ne pas ajouter de frais non confirmés.

### 2.5 Remboursement V1

Un paiement encaissé ne se rembourse pas en restituant un crédit de pass.

Le remboursement est effectué par l'administration hors du mécanisme de remboursement automatique, puis enregistré avec une référence. Le dossier doit rester visible jusqu'au remboursement effectivement déclaré et audité.

Un refus d'une commande déjà payée doit entraîner un suivi de remboursement et empêcher son règlement au restaurant. En revanche, les règles d'annulation à l'initiative du client sont **encore à discuter** : ne pas activer par défaut une annulation libre avant acceptation ni déduire une politique après acceptation.

## 3. Catalogue actuel et évolution nécessaire

### 3.1 État vérifié dans le code

Le modèle `Meal` existe dans `prisma/schema.prisma`, avec son restaurant, son nom, sa description, son image, sa disponibilité et ses prix.

- `MealType` : `BREAKFAST`, `LUNCH`, `DINNER`, `SNACK`.
- `MealPriceType` : `FIXED`, `MULTIPLE`, `RANGE`.
- `MealPricing` : variantes avec libellé et prix.
- `includedItems` : liste descriptive d'éléments compris dans le prix du plat.
- Aucune catégorie distinguant plat principal, entrée, dessert ou boisson dans ce catalogue Juna Eats.
- Pas de valeur « À tout moment » dans `MealType` actuellement.

Les contrôles actuels des variantes autorisent notamment des prix à partir de 100 XOF ; les nouvelles règles de montants entiers et de bornes doivent être appliquées explicitement, sans modifier silencieusement les seuils historiques.

Fichiers de référence :

- `src/validators/meal.validator.ts`
- `src/services/meal.service.ts`
- `src/repositories/meal.repository.ts`
- `src/routes/meal.routes.ts`
- Web : `juna-web/app/(main)/dashboard/meals/page.tsx`.

Le catalogue QResto est distinct : ne pas utiliser ses modèles ou ses catégories pour remplacer le catalogue des prestataires Juna Eats.

### 3.2 Catégorie et moment : deux notions indépendantes

Proposition de noms techniques :

| Catégorie | Valeur proposée |
| --- | --- |
| Entrée | `STARTER` |
| Plat principal | `MAIN_COURSE` |
| Dessert | `DESSERT` |
| Boisson / Jus | `DRINK` |

Ajouter un champ de catégorie à `Meal`. Les noms techniques ne sont pas un contrat déjà implémenté.

Le moment du repas reste indépendant : un plat peut être « Plat principal + Déjeuner », une boisson « Boisson / Jus + À tout moment ».

Ajouter `ANYTIME`, affiché « À tout moment », est la proposition pour le cas demandé. Ce n'est pas un champ de texte libre. Le restaurant choisit l'indication, pas le client. Elle ne signifie pas que le restaurant est ouvert en permanence. La confirmation définitive de ce libellé et de son comportement de filtrage reste à prendre.

### 3.3 Composition déjà incluse et supplément achetable

Exemple possible dans le modèle actuel, sans affirmer qu'il existe en base :

- Article : « Poulet braisé, riz et jus de bissap », prix final 3 000 F.
- `includedItems` : riz, un jus de bissap.
- Ces éléments sont descriptifs et compris dans les 3 000 F, sans ligne de facturation séparée.
- Si le catalogue propose aussi un jus à 500 F, le client peut ajouter un deuxième jus : total 3 500 F.

Les interfaces distinguent « Inclus dans le plat » et « À ajouter ». Ne pas convertir automatiquement `includedItems` en suppléments facturables, ni facturer une seconde fois les éléments inclus.

### 3.4 Migration des articles historiques

Ne pas classifier des articles à partir de leur nom : un article nommé « Bissap » ne doit pas devenir un plat principal par défaut.

Proposition prudente : champ nullable pendant la transition ; les articles historiques non classés restent compatibles avec leurs usages existants mais ne participent pas aux nouveaux Bons plans avant classification par leur propriétaire ou un admin autorisé. Exiger une catégorie pour les nouvelles créations après mise à jour des interfaces.

Cette stratégie doit prévoir le décalage de déploiement backend, web et versions mobiles déjà distribuées : ne pas rejeter brutalement toutes les anciennes créations. La date d'application de l'obligation est un choix de déploiement à valider.

## 4. Architecture backend proposée

### 4.1 Isolation fonctionnelle

Créer le domaine dans `src/modules/bons-plans/`, avec ses routes, contrôleurs, services, repositories, validateurs et types.

Réutiliser les comptes, prestataires et articles `Meal` existants. Réutiliser les clients d'infrastructure FeexPay, les utilitaires de sécurité, de logs et d'emails lorsque adaptés.

Proposition pour contenir les risques : modèles propres `BonPlanCheckout`, `BonPlanOrder`, `BonPlanOrderLine`, `BonPlanPaymentAttempt`, `BonPlanRefund`, avec un lien explicite vers un règlement administré. Les noms et le découpage définitifs seront arrêtés à la revue du schéma avant migration.

Une commande Bons plans ne doit pas se faire passer pour une commande avec abonnement ni pour une commande payée par crédits Juna. Les gardes actuels de ces domaines restent en place.

### 4.2 Données durables nécessaires

| Objet | Données et garanties |
| --- | --- |
| Checkout | Client, restaurant, intention originale, clé d'idempotence, devise XOF, total, commission, net, état financier |
| Ligne | Rôle principal/ajout, identité d'article et de variante, nom, contenu inclus, mode de prix, prix unitaire et quantité figés |
| Tentative de paiement | État, référence unique éventuelle, callback identifiable, début d'appel, vérifications et incident éventuel |
| Commande | Numéro unique, propriétaire, restaurant, réception, note, dates métier et lien unique au checkout payé |
| Remboursement | Commande, montant, motif, état, référence du remboursement externe, admin et date de confirmation |
| Affectation au règlement | Montant net figé, commande unique dans les lots, blocages et historique des actions admin |

Conserver des snapshots suffisants pour les reçus, les réclamations et les rejeux même si un article, une variante ou son image change ou disparaît. Une suppression du catalogue ne doit pas supprimer les preuves financières.

Le modèle ne doit pas dépendre d'un `Meal` encore présent pour comparer une intention déjà soumise.

### 4.3 Montants et contraintes

Pour ces nouvelles données, utiliser des entiers XOF avec bornes explicites : ni décimales, ni valeurs non finies, ni montants négatifs, ni dépassement au calcul quantité × prix. L'arrondi de la commission doit être unique et reproductible.

Proposition à valider : calculer `commission = arrondi(totalArticles × 5 / 100)` au franc sur le total de la commande, puis `net = totalArticles - commission`. Ne pas mélanger un calcul par ligne avec ce calcul global. Ajouter les exemples limites aux tests.

Figer les montants à l'initiation du paiement. Si le prix change avant la réservation du checkout, refuser le devis périmé et faire confirmer le nouveau total ; ne pas débiter silencieusement un autre montant.

## 5. Catalogue public et composition

La sélection se fait **par restaurant**, avant la pagination globale. Un simple `take: 3` global est incorrect. Utiliser un classement par restaurant, avec tri déterministe `createdAt DESC, id DESC` ou un équivalent validé.

Filtrer selon le statut du prestataire, la disponibilité des articles et la ville. Les règles exactes d'un éventuel filtre « moment » avec `ANYTIME` sont à documenter avant réalisation.

Proposer au détail les ajouts actifs du même restaurant, regroupés par catégorie. Ne pas introduire de deuxième plat principal comme supplément par défaut : cette possibilité n'a pas été confirmée.

Le serveur rejette les compléments d'un autre restaurant même si les interfaces ne les affichent jamais. Consolider les lignes identiques ou refuser leurs doublons selon une règle stable, sans contourner les plafonds de quantité.

Une lecture publique ne révèle pas les coordonnées privées de paiement ou les données personnelles du propriétaire du restaurant.

## 6. Devis, idempotence et concurrence

1. Le client compose sa commande et demande un devis recalculé côté serveur.
2. Le serveur vérifie catégories, propriété restaurant, disponibilité, prix, quantités, réception et limites de note.
3. Le client confirme le total et soumet une intention identifiée par un UUID.
4. Le serveur réserve durablement le checkout et sa première tentative avant tout appel réseau.
5. FeexPay est appelé hors de la transaction de base de données.
6. La réponse est rattachée conditionnellement à la tentative, sans écraser une confirmation déjà reçue.

Le contrat de devis doit inclure une preuve serveur ou une version vérifiable de la composition et du total attendu. Une validation purement visuelle ne suffit pas contre une modification concurrente du catalogue.

Une même clé et une même intention renvoient le checkout existant. Une même clé avec un contenu différent produit un conflit explicite, sans appel FeexPay ni nouvelle commande. Comparer l'intention figée, y compris variante, montant libre, quantités, réception, adresse et note selon leur normalisation.

Une erreur ambiguë conserve le checkout pour reprise ; le web et le mobile devront persister la clé par compte avant l'appel réseau. Une double soumission concurrente doit être protégée par des contraintes uniques et des verrouillages réels, pas seulement un bouton désactivé.

## 7. Encaissement FeexPay et webhook partagé

Le webhook actuel distingue abonnements, QResto et achats de pass Juna dans `src/controllers/payment.controller.ts`. Ajouter un routage explicite Bons plans sans modifier les traitements historiques.

- Callback identifiable, par exemple `bonplan:<attemptId>` ; le format exact est à fixer dans le contrat.
- Ne jamais faire confiance au statut, au montant ou au domaine annoncé dans le payload seul.
- Revérifier référence, montant, devise si disponible et identité de tentative via les informations authentifiées de FeexPay.
- Une branche ne passe à la suivante que sur une référence explicitement inconnue, jamais sur une panne réseau ou une erreur métier.
- Un callback précoce doit pouvoir rattacher une référence encore absente localement après vérification authentifiée.
- Un succès vérifié émet au plus une commande payable au restaurant et un reçu, dans une transaction idempotente.
- Un rejet certain peut finaliser un échec. Timeout, absence de référence et résultat inconnu restent en vérification.
- Une réconciliation relit l'état ; elle ne déclenche jamais un second débit pour résoudre une incertitude.
- Un succès tardif après échec, refus ou remboursement doit être signalé pour traitement humain, sans rouvrir silencieusement une commande ni payer deux fois.

Distinguer état financier et état de préparation. Une commande non payée ne doit pas pouvoir être acceptée puis réglée au restaurant.

Prévoir le cas d'un article désactivé pendant le paiement : ne pas perdre la trace d'un succès réel et ne pas le convertir en faux échec. La politique de traitement ou de remboursement de cette commande doit être explicite avant activation en production.

## 8. Réception, réclamations et reversements

Les états métier proposés comprennent : en attente de paiement, payée/en attente du restaurant, acceptée, refusée, reçue et sous traitement de remboursement. Ils ne doivent pas être confondus avec les états du paiement.

Seul le restaurant concerné traite la commande. Seul le client propriétaire confirme sa réception, hors action support/admin autorisée et auditée. La consultation est limitée au client, au restaurant concerné et aux admins habilités.

La règle des huit heures du pass Juna **n'est pas automatiquement adoptée** pour les Bons plans. Le point de départ, l'acceptation tardive et les conditions de blocage doivent être confirmés. En attendant, ne construire aucun reversement fondé sur une auto-réception non décidée.

Les réclamations liées à ces nouvelles commandes nécessitent un rattachement explicite : `SupportTicket` ne doit pas recevoir un identifiant qui désigne un autre modèle par convention implicite. Une réclamation ou un blocage de règlement doit être revérifié sous verrou avant l'action financière.

Pour les lots, choisir explicitement entre l'extension des lots existants et des lots propres aux Bons plans. Aucun mélange implicite avec les soldes Juna. Garantir : une commande dans un seul lot, somme recalculée, reçu confirmé, absence de remboursement ou de blocage, admin identifié.

Le déclenchement FeexPay et la confirmation manuelle doivent se verrouiller mutuellement. Un envoi incertain ne peut pas être remplacé par une déclaration manuelle de paiement sans résolution explicite. La reprise ne doit jamais payer une deuxième fois.

## 9. Remboursement manuel et audit

Prévoir au minimum : dossier ouvert/à traiter, remboursement confirmé et historique de décision. Une confirmation exige une référence non vide, le montant, l'identité admin et une date d'exécution.

La commande et son règlement doivent être verrouillés de façon cohérente : un remboursement ne doit pas courir contre un virement en cours. Si le versement est déjà parti ou incertain, signaler un incident à examiner plutôt que modifier rétroactivement le solde.

La confirmation d'un remboursement est idempotente ; un rejeu ne crée pas un second remboursement et ne modifie pas silencieusement une référence déjà enregistrée. Le montant ne peut pas dépasser le payé effectivement remboursable.

Les remboursements partiels, les frais non récupérables et les droits précis de déclenchement restent hors contrat tant qu'ils ne sont pas décidés. La V1 ne promet ni remboursement instantané, ni remboursement automatique FeexPay, ni avoir sur un pass.

## 10. Contrat API proposé

Tous les chemins ci-dessous sont des **propositions à implémenter**, pas des routes déjà disponibles. Préfixe commun `/api/v1`.

| Méthode et chemin proposé | Accès | Fonction |
| --- | --- | --- |
| `GET /bons-plans` | Public | Trois derniers plats principaux par restaurant, ville, pagination |
| `GET /bons-plans/:mealId` | Public | Plat principal, prix, inclus, réception et ajouts |
| `POST /bons-plans/quotes` | Client connecté | Vérifier composition et produire le devis |
| `POST /bons-plans/checkouts` | Client connecté | Réserver l'intention et initier le paiement |
| `GET /bons-plans/checkouts/:id/status` | Client propriétaire | Suivre ou réconcilier un paiement sans nouveau débit |
| `GET /bons-plans/orders/me` | Client connecté | Commandes du compte, pagination |
| `GET /bons-plans/orders/provider/me` | Prestataire | Commandes de son restaurant, pagination |
| `GET /bons-plans/orders/:id` | Propriétaire/resto/admin | Détail et reçu selon les droits |
| `POST /bons-plans/orders/:id/accept` | Restaurant concerné | Accepter une commande payée |
| `POST /bons-plans/orders/:id/refuse` | Restaurant concerné | Refuser et ouvrir le suivi de remboursement |
| `POST /bons-plans/orders/:id/confirm-received` | Client propriétaire | Confirmer la réception |
| `/admin/bons-plans/...` | Admin | Listes, dossiers de remboursement, règlement, audit |

Étendre les contrats de création, modification et lecture `Meal` pour la catégorie et le moment. Toutes les listes exposant ces articles doivent rester cohérentes : détail, catalogue prestataire et vues utilisées par les pass.

Les routes d'annulation client, de réclamation et les actions admin détaillées seront fixées avec leurs règles avant leur implémentation. Respecter les enveloppes de réponse et les erreurs structurées existantes ; distinguer validation, accès interdit, conflit d'intention, indisponibilité et paiement incertain.

## 11. Plan de réalisation et vérifications

### Phase A : catalogue

- Migration additive des catégories et, après confirmation, de « À tout moment ».
- Stratégie de classification historique et compatibilité des anciens clients.
- Validation, repository, services et sérialisation cohérents.
- Sélection des trois derniers par restaurant et détail avec ajouts.

### Phase B : commande et paiement

- Revue du schéma puis migration additive des nouvelles données.
- Devis, calcul des lignes, snapshots et idempotence.
- Réservation des tentatives, FeexPay, webhook et réconciliation.
- Régressions des branches abonnements, QResto et pass Juna.

### Phase C : traitement et opérations financières

- Consultation, acceptation/refus, réception et réclamations.
- Remboursement manuel audité et exclusion des commandes non dues.
- Règlement admin déclenché ou déclaré manuel, avec concurrence protégée.
- Notifications et emails fiables : paiement, nouvelle commande au resto, refus, réception, remboursement et règlement selon les destinataires définis. Ne pas envoyer un email de nouvelle commande exploitable avant paiement confirmé.
- Réutiliser une file durable et la cadence existante adaptée, sans nouveaux logs à vide ni promesse de notification instantanée.

### Phase D : recette backend avant interfaces

Tests contre une base isolée, sans argent réel, avec FeexPay et emails simulés :

- Deux restaurants avec plus de trois plats : classement bien limité à trois **par restaurant**.
- Nouvelle boisson ou modification d'un ancien plat : sélection principale inchangée.
- Articles non classés, inactifs et restaurants inéligibles exclus selon la politique définie.
- Plat principal seul accepté ; aucune option imposée.
- Ajouts hors restaurant, prix falsifiés, variantes étrangères et montants hors bornes refusés.
- Contenu déjà inclus non refacturé ; quantités, arrondi et plafonds corrects.
- Prix modifié pendant la préparation du paiement : nouveau total à confirmer.
- Rejeux identiques et conflits d'intention, y compris suppression d'article après soumission.
- Deux paiements simultanés, timeout, callback précoce, webhook répété et succès tardif.
- Jamais de commande réglable au restaurant avant paiement confirmé.
- Refus après paiement : dossier de remboursement durable, aucun reversement.
- Deux admins concurrents sur remboursement ou règlement : une seule action effective.
- Lecture/action d'un autre client ou restaurant refusée ; pagination et erreurs HTTP réelles.
- Parcours complet en HTTP avec JWT, puis tests existants et TypeScript.

### Phase E : web puis mobile

Une fois le backend validé :

1. Web prestataire : classification et prix explicites ; web client : découverte, composition, total, note, paiement, reprise, suivi et remboursement.
2. Mobile : mêmes règles et mêmes contrats ; intentions persistées par compte, reprise après fermeture, erreurs réseau distinctes d'un refus et actualisation des états.
3. Mise à jour de la documentation API et recette croisée avant publication.

## 12. Décisions ouvertes et limites de la première vague

| Point | Situation |
| --- | --- |
| Annulation client avant/après acceptation | Discussion explicitement reportée par le fondateur ; ne pas présumer la règle du pass Juna |
| Auto-réception et délai éventuel | Non confirmés pour les Bons plans ; pas de copie implicite du cron huit heures |
| « À tout moment » | Besoin identifié ; `ANYTIME` proposé, libellé et filtres à confirmer |
| Classification historique | Transition nullable proposée ; stratégie et obligation progressive à valider |
| Arrondi de la commission | 5 % confirmé ; arrondi global au franc proposé à confirmer |
| Quantités et nombre de lignes | Plafonds techniques à fixer et documenter |
| Note spéciale | Facultative confirmée ; longueur maximale et traitement à fixer |
| Rupture pendant un paiement en cours | Succès financier à conserver ; politique de traitement à fixer |
| Frais de livraison | Ne pas ajouter de tarification ou de collecte sans décision explicite |
| Remboursement partiel | Non confirmé ; ne pas promettre cette capacité |
| Lots communs ou séparés | Architecture à arrêter avant toucher aux reversements partagés |

On peut avancer sur les fondations du catalogue et la sélection pendant que les règles reportées sont discutées. L'ouverture du paiement en production attend la définition des chemins de refus, de remboursement, de réception et de règlement nécessaires à un parcours complet.

## 13. Critères de fin

Le backend est prêt pour le web lorsque les contrats sont documentés, les migrations vérifiées sans perte, les permissions et les courses financières testées, le parcours HTTP complet validé, et qu'aucune décision encore ouverte n'est transformée silencieusement en comportement actif.

L'implémentation de cette fonctionnalité ne modifie pas les crédits ou les compositions des pass Juna, le fonctionnement des abonnements historiques ni les données QResto.

## 14. Parcours d'achat validé après implémentation du backend

Voir [les-bons-plans-parcours-achat.md](les-bons-plans-parcours-achat.md) : trois
étapes, composition puis réception puis paiement, web d'abord et mobile ensuite.
La nouvelle route publique `POST /bons-plans/preview` retourne uniquement le prix
serveur des articles avant le choix de réception. Elle ne remplace pas le devis
final authentifié, ne crée aucune commande et ne déclenche aucun paiement.
