# Le Juna - nouvelle offre Juna Eats

Ce document conserve la spécification d'origine du fondateur (section 1, verbatim), précise les règles confirmées ensemble (section 2), puis décrit le plan technique backend révisé et les décisions encore ouvertes (section 3). Mise à jour : 20 décembre 2026. La mise à jour du document ne vaut pas lancement de l'implémentation.

---

## 1. Spécification d'origine (verbatim)

# **Le Juna : la nouvelle offre de Juna Eats**

## **1. Pourquoi on change**

**Côté restos :** une fois inscrits, ils doivent créer des formules et des abonnements. Ça prend trop de temps et beaucoup n'y arrivent pas. On leur demande aussi des compromis sur leurs prix, alors que certains s'en foutent.

**Côté clients :** ils ne comprennent pas directement ce qu'est un abonnement. Ils doivent le suivre tous les jours, même malades ou pas dispo, et à la fin exacte de la durée, c'est fini. Ils sont aussi limités aux plats d'un seul resto.

## **2. C'est quoi un Juna ?**

Un ticket, créé par nous, qui donne accès à des plats de plusieurs restos, et aussi à des jus, boissons, compléments ou desserts, selon ce qu'on y met.

Il couvre un nombre de plats défini. Par exemple, un Juna à 6 000 F peut donner droit à 6 plats, à choisir parmi 30.

## **3. Ce qu'on configure à chaque création**

- le prix ;
- le nombre de plats couverts ;
- les plats et les extras au choix, et leurs restos ;
- le type : déjeuner ou dîner ;
- la durée de validité : 21, 30, 36 jours, etc. ;
- des plats en plus, quand on est en promo.

## **4. Côté client**

1. Il achète un ou plusieurs Juna et paie Juna Eats.
2. Il voit les plats que son Juna contient.
3. Au jour le jour, il commande le plat qu'il veut, chez le resto qu'il veut, tant que c'est inclus. Rien n'est composé à l'avance.
4. Il peut sauter des jours sans problème.
5. Quand la durée est passée, le Juna expire, fini ou pas, et il ne peut plus commander avec.
6. Il peut en reprendre un quand il veut.

Pour lui, c'est comme passer de simples commandes.

## **5. Le choix des plats**

La liste des plats d'un Juna ne change pas quand le client commande. Il peut prendre le même plat tous les jours s'il veut, ou varier.

À chaque commande, seul le nombre de plats restants diminue : 6, puis 5, puis 4. Si le resto refuse ou annule, le plat est recompté dans son Juna.

## **6. Côté resto**

1. Il s'inscrit et ajoute ses plats, comme aujourd'hui.
2. Il précise s'il livre ou pas.
3. Il reçoit des commandes normales.

Il n'a rien d'autre à faire. La réception du repas se règle directement entre lui et le client.

## **7. La réception du plat**

1. Le client montre sa commande dans l'app pour prouver que c'est bien lui.
2. Il confirme qu'il a reçu son plat.
3. S'il ne confirme pas, n'annule pas et ne contacte pas le service client, la commande est marquée comme reçue automatiquement 8 heures après avoir été passée. Il en est informé à l'avance.

## **8. L'argent**

Le client paie Juna Eats. Pour chaque plat, le resto touche **95 % du prix de son plat**, et on garde **5 %** de commission.

Chaque soir, il reçoit en une seule fois l'argent de toutes ses commandes marquées comme reçues. Celles qui ne le sont pas encore passent au versement du lendemain soir.

Le prix du Juna ne le concerne pas : c'est nous qui vendons, et c'est nous qui choisissons les plats et fixons le prix en conséquence.

## **9. Ce qui change dans l'app**

- **Backend :** on garde tout le travail fait sur les abonnements.
- **Frontend :** on enlève les abonnements créés par les restos et les propositions de formules des clients.
- **Le Juna** devient le produit principal.

---

## 2. Règles métier confirmées avec le fondateur

Cette section précise et complète la spécification d'origine, conservée verbatim en section 1. En cas d'ambiguïté, les règles confirmées ci-dessous font référence, notamment pour la composition des articles et le délai de réception.

### 2.1 L'unité commandable : un plat complet défini par le restaurant

- **Le restaurant crée son plat complet à la source**, dans son catalogue, et précise lui-même les éléments inclus : plat seul, ou par exemple « plat + jus + dessert ».
- **Le restaurant fixe le prix final de l'ensemble. Juna Eats ne modifie ni ce prix ni sa composition.** L'administration sélectionne ces plats tels quels pour ses offres et fixe uniquement le prix de vente du pass.
- Le terme « article » dans ce document désigne ce plat complet du catalogue restaurant ; il ne désigne plus un assemblage créé par l'administration.
- Jus, eau, boisson, complément ou dessert sont des éléments inclus dans le plat complet. Ils ne sont pas sélectionnés séparément par le client, ni décomptés dans un quota indépendant.
- **Une unité de plat complet consomme un crédit**, avec tous ses éléments inclus. Deux unités consomment deux crédits.
- Chaque plat complet appartient à un seul restaurant. Un pass peut permettre de choisir parmi les plats de plusieurs restaurants.
- Le client voit les plats déjà définis et leur contenu exact. Il peut reprendre le même plat ou varier ; commander ne retire pas le plat de la liste.
- Cette décision remplace la précédente proposition d'articles composés par Juna Eats : pas de couche `JunaArticle` / `JunaArticleComponent` à créer pour ce besoin.

### 2.2 Achat, validité et liberté d'utilisation

- La validité du pass commence **à la confirmation du paiement réussi**, pas à la première utilisation, ni à l'ouverture d'un écran, ni à la réception tardive d'un webhook.
- Le client peut acheter plusieurs Juna. Chaque pass possède son propre solde et sa propre expiration.
- Le client peut sauter des jours sans consommation de crédit.
- **Aucun plafond quotidien** : il peut utiliser plusieurs crédits le même jour, voire tous ses crédits ce jour-là.
- À expiration, aucun nouveau repas ne peut être commandé avec ce pass, même s'il reste des crédits. Une commande valablement passée avant l'expiration continue son cycle de traitement.
- Les bonus promotionnels accordés à l'achat font partie du solde initial ; ils ne sont pas recalculés après coup.

### 2.3 Commande, réception et restitution des crédits

1. Le client commande un article inclus dans l'un de ses Juna valides. Les crédits nécessaires sont réservés immédiatement : ils cessent d'être disponibles pour d'autres commandes.
2. Le restaurant accepte explicitement la commande et prépare le repas.
3. Le client reçoit le repas, en retrait ou en livraison selon les modes effectivement proposés par le restaurant, puis appuie sur **« J'ai reçu mon repas »**.
4. La confirmation rend la commande éligible au reversement effectué par un admin Juna depuis le dashboard. Elle ne déclenche aucun virement automatique.
5. Sans intervention du client, la réception est confirmée automatiquement **8 heures après le passage de la commande**, uniquement si le restaurant l'a acceptée, si elle n'est pas annulée et si aucune réclamation susceptible de bloquer la réception n'est ouverte.

Précisions impératives :
- L'acceptation du restaurant et la confirmation de réception par le client sont **deux événements distincts**.
- Le restaurant ne peut pas confirmer la réception au nom du client pour provoquer son reversement.
- Une commande refusée ou jamais acceptée ne doit jamais être confirmée reçue automatiquement.
- Le client est informé de l'auto-confirmation et de son échéance avant de valider sa commande. Un éventuel rappel supplémentaire ne remplace pas cette information.
- Le refus du restaurant ou une annulation autorisée restitue les crédits réservés **une seule fois**. La confirmation d'une commande ne débite pas les crédits une deuxième fois.
- Une restitution après expiration ne prolonge pas le pass et ne le rend pas de nouveau utilisable.
- **Aucun délai d'annulation automatique faute de réponse du restaurant.** La commande reste en attente et ses crédits réservés jusqu'à acceptation, refus ou annulation par le client ; le simple passage de huit heures ne l'annule pas et ne la confirme pas.
- **Le client peut annuler librement avant acceptation. Après acceptation, il passe par le support.** Le refus ou une annulation autorisée restitue les crédits une seule fois.
- Une réclamation de non-réception bloque l'auto-confirmation et le reversement jusqu'à résolution par le support. Les effets de cette résolution doivent être explicites et audités.
- L'acceptation et l'annulation concurrentes doivent être départagées atomiquement : une commande annulée ne peut plus être acceptée.
- Sans limite de réponse du restaurant, une acceptation après huit heures est conservée mais exclue de l'auto-confirmation : réception explicite du client ou décision support. Ce garde-fou ne repousse pas l'échéance et n'annule pas la commande (§3.13).

### 2.4 Argent et reversements

- Le client paie son pass à Juna Eats via la plateforme.
- Le restaurant reçoit **95 % du prix restaurant de l'article fourni**, et Juna Eats retient **5 %**. Le prix de vente du pass au client est indépendant de cette base restaurant.
- Le taux validé est fixe : pas de commission variable par offre dans cette première version.
- **Première version : reversements effectués manuellement par un admin Juna depuis le dashboard. Pas d'envoi automatique du soir pour les commandes Juna.** L'automatisation quotidienne reste une évolution future, pas un prérequis de lancement.
- Le système calcule les montants dus et permet de regrouper les commandes reçues et éligibles d'un restaurant dans un lot contrôlé par l'admin. Toutes les dettes non réglées restent visibles, même anciennes.
- **Les deux actions admin sont confirmées pour la première version** : déclencher un virement FeexPay depuis le dashboard (`TRIGGERED`), ou enregistrer un règlement déjà effectué hors plateforme (`MANUAL`). La deuxième action n'envoie aucun argent.
- **À chaque nouvelle commande, le prix restaurant actuel s'applique**, même si le pass a été acheté avant une hausse. La commande fige ce prix et son net restaurant ; les commandes déjà passées ne sont jamais recalculées.
- Juna Eats surveille l'évolution des coûts et ajuste le prix de ses futurs pass. Le prix payé et le solde d'un pass déjà acquis ne changent pas rétroactivement.
- Les paiements et reversements des anciens abonnements restent inchangés et séparés de ce regroupement.

### 2.5 Livraison ou retrait : organisation directe

- Les restaurants indiquent déjà leurs modes disponibles. Afficher **sur chaque plat du pass** s'il est proposé en livraison, en retrait sur place, ou les deux.
- Le choix affiché doit respecter les capacités réelles du restaurant ; ne pas proposer la livraison à un restaurant qui ne fait que du retrait.
- L'organisation de la réception et les conditions éventuelles de livraison se règlent **directement entre client et restaurant**. Juna ne calcule, n'encaisse et ne reverse pas de frais de livraison dans ce nouveau parcours.
- Ne pas assimiler « livraison disponible » à « livraison gratuite ». Ne pas ajouter un paiement de livraison ni une procédure logistique à cette vague.
- Le paiement du pass et le reversement dû pour les plats restent gérés par la plateforme. Cette règle ne modifie pas le parcours des anciens abonnements.

## 3. Plan technique révisé (backend uniquement, cette vague)

Ce plan est une conception à implémenter et tester, pas une description de fonctionnalités déjà livrées. La présente modification concerne uniquement la documentation.

### 3.1 Périmètre et compatibilité

Backend seul : schéma, services, routes, notifications, tâches planifiées et tests. Les interfaces admin, web et mobile seront traitées séparément, après validation du backend.

À conserver :
- Comptes `User` et `Provider`, authentification et infrastructure d'upload. Le catalogue `Meal` est réutilisé et enrichi pour décrire les éléments inclus dans le plat complet, sans supprimer les données existantes.
- Transport FeexPay entrant et sortant, vérification des statuts, réconciliation, protection contre les appels doublons et infrastructure de notifications.
- `Subscription`, `SubscriptionMeal`, `ActiveSubscription` et propositions existantes : aucune suppression de données ou interruption des abonnements en cours.
- Module QResto indépendant : cette évolution concerne Juna Eats, pas ses modèles ou son fonctionnement.

À adapter explicitement, et non à considérer comme réutilisable « tel quel » :
- `Payment.orderId` est actuellement obligatoire et unique : il désigne une commande d'abonnement. Acheter un pass n'est pas commander un article à un restaurant.
- `Order.subscriptionId` est actuellement obligatoire, et `ACTIVE` signifie aujourd'hui activation par le client. Cela ne constitue pas une acceptation par le restaurant.
- `Payout.orderId` et sa relation `order` sont actuellement obligatoires. Les services, pages de pilotage, emails et calculs supposant une commande unique doivent devenir compatibles avec un lot Juna.
- Les branches Juna ne doivent pas emprunter les chemins d'activation, d'expiration ou de payout immédiat propres aux abonnements.

### 3.2 Modèle de données proposé (additif)

Les noms ci-dessous sont indicatifs. Le schéma Prisma final devra inclure toutes les relations inverses, contraintes et index ; cette liste n'est pas un schéma directement exécutable.

**Enrichissement de `Meal`, sans catalogue d'articles admin parallèle** :
- Le restaurant renseigne la composition de son plat complet et son prix final dans le catalogue existant.
- Ajouter une description structurée des éléments inclus (libellé, type et quantité éventuelle), avec validation côté serveur et gestion dans les routes du catalogue restaurant. La représentation Prisma exacte sera déterminée à l'implémentation ; il ne s'agit pas de produits à acheter séparément ni d'un configurateur client.
- Le `Meal` et son prix final restent la source. Aucun prix de composant n'est ajouté par l'administration et aucune somme automatique d'extras ne remplace le prix final fixé par le restaurant.
- Pour les plats à prix variable ou à variantes (`MealPricing`), exiger une sélection restaurant avec un prix final déterminé avant inclusion dans une offre. Proposition pour la première version : seuls les plats ou variantes à prix final explicite sont éligibles, sans négociation au moment de commander.
- Un plat non disponible ou un restaurant inactif ne peut plus recevoir de nouvelles commandes ; son historique et la composition des commandes déjà passées restent conservés.

**`JunaOffer` et `JunaOfferItem`** :
- Offre : nom, prix de vente, `mealsIncluded`, `mealType` limité à `LUNCH` ou `DINNER`, `validityDays`, `bonusMeals`, libellé promotionnel et état de publication.
- `JunaOfferItem` référence directement un **`Meal` complet du catalogue restaurant**, avec une variante explicitement choisie si nécessaire. Un même restaurant peut fournir plusieurs plats. Aucun jus ou dessert isolé n'est ajouté au pass pour composer ensuite un repas.
- Pas de champ `commissionPercent` modifiable : appliquer le taux métier fixe de 5 %.
- Validation serveur : prix, crédits et durée valides, bonus non négatif, offre non vide et articles cohérents avec le périmètre annoncé.

**`JunaCheckout`** (intention d'achat avant l'appel FeexPay) :
- Client, offre/révision sélectionnée, montant et devise attendus, crédits de base/bonus, durée et sélection d'articles contractuels figés pour cette intention d'achat.
- Identifiant de requête client pour reprendre une initiation sans créer un deuxième achat ou débit.
- Adaptation proposée : `Payment.orderId` devient nullable et ajout d'un lien unique `junaCheckoutId` nullable. Un paiement vise exactement une commande d'abonnement ou un checkout Juna, jamais les deux ni aucun.
- Les anciens paiements gardent leur `orderId`. Toute lecture, notification ou réconciliation commune doit distinguer les deux types.

**`JunaPurchase`** (pass acquis après succès vérifié) :
- Client, offre d'origine, checkout/paiement unique, crédits totaux et disponibles, date effective de paiement et expiration.
- Un seul pass émis par checkout/paiement réussi, même après plusieurs callbacks, vérifications ou reprises.
- Le prix payé pour le pass, les crédits de base/bonus, la durée et la sélection de plats achetée sont conservés par révision ou snapshot. En revanche, le prix restaurant n'est pas bloqué à l'achat du pass : chaque nouvelle commande utilise le prix actuel du restaurant. La composition promise et ses éventuelles modifications restent un point distinct du prix (§3.10).
- La liste contractuelle reste distincte de la disponibilité actuelle : un article peut être temporairement indisponible sans effacer le droit et son historique.
- Pour les nouveaux montants, utiliser des entiers XOF ou un type décimal exact, pas de calcul financier en `Float` non maîtrisé. L'arrondi de la commission reste à fixer (§3.10).

**Commandes Juna dans `Order`** :
- `subscriptionId` devient nullable. Ajout de `junaPurchaseId`, `mealId` (et variante retenue si nécessaire), restaurant responsable, quantité/crédits réservés et snapshot du contenu, des prix et du net restaurant.
- À la création de chaque commande, relire le prix final actuel du plat/variante chez le restaurant ; calculer puis figer `providerAmount`, la base brute, la commission et le contenu livré. Une modification ultérieure n'affecte pas cette commande. Le prix du pass ne remplace jamais le prix restaurant.
- Enregistrer l'acceptation/refus du restaurant et son horodatage (`acceptedAt`), le passage de commande (`createdAt`), l'échéance d'auto-confirmation (`autoConfirmAt = createdAt + 8h`), la réception et son origine (`CLIENT` ou `AUTOMATIC`).
- Enregistrer la restitution des crédits par un mouvement unique lié à la commande, ou un marqueur durable équivalent, pour empêcher les restitutions multiples.
- Une commande vise soit un abonnement, soit un pass et un article Juna ; jamais les deux ni aucun. Défendre aussi cet invariant en base lorsque possible, pas uniquement dans le contrôleur HTTP.
- Les noms des statuts/enums seront arrêtés après inventaire des usages existants. Ne pas réinterpréter globalement `ACTIVE` comme « accepté par le restaurant ».

**Crédits et réclamations** :
- Tenir une trace durable des mouvements de crédit : attribution, réservation, restitution, avec lien à leur événement d'origine et unicité.
- Utiliser le support existant (`SupportTicket.orderId`) lorsque pertinent, avec une règle explicite sur les réclamations qui bloquent réception et versement.
- Réclamation, annulation et confirmation doivent se coordonner sous le même verrou transactionnel de commande. Un simple contrôle préalable hors transaction ne suffit pas.

**`PayoutOrder` et extension de `Payout`** :
- `Payout.orderId` devient nullable **en conservant son unicité pour les anciens abonnements** ; leur relation reste renseignée.
- Un lot Juna lie ses commandes par `PayoutOrder`, avec `orderId` unique et montant net figé par ligne.
- Le lot enregistre restaurant, devise, montant total, commandes incluses, admin responsable, date de traitement, référence et état du règlement. Si l'admin déclenche FeexPay, figer la destination avant l'appel ; si l'admin enregistre un règlement extérieur, conserver les justificatifs et sa référence sans simuler un succès FeexPay.
- Identité de lot et verrous empêchent deux actions admin concurrentes de régler les mêmes commandes. La réconciliation d'une opération FeexPay déjà initiée reste possible sans déclencher de nouveau virement.
- Un payout vise une commande d'abonnement ou un lot Juna cohérent, pas un objet sans origine. Les suppressions ne doivent pas effacer les preuves financières.

### 3.3 Achat et activation d'un pass

1. Le serveur vérifie l'offre publiée, puis crée/récupère le checkout idempotent et fige ses conditions avant l'appel FeexPay. Le montant ne provient jamais du frontend.
2. Il utilise le transport de collecte FeexPay et enregistre la tentative avant tout appel réseau.
3. Un timeout ne vaut pas échec certain : conserver l'état incertain et rechercher le résultat réel, sans initier un autre débit automatiquement.
4. Après vérification authentifiée de la référence, du montant, de la devise et du rattachement au checkout, traiter le succès de façon atomique et idempotente.
5. Créer le pass avec `mealsTotal = mealsIncluded + bonusMeals` selon le snapshot contractuel de l'achat.
6. `purchasedAt` désigne la date effective du paiement réussi, enregistrée une seule fois. `expiresAt` est calculé à partir de cette date et de la durée achetée. Une notification tardive n'allonge pas la validité.
7. Si la date effective n'est pas fournie de façon fiable par FeexPay, définir et tracer la date serveur de première confirmation fiable, sans la réinitialiser lors des reprises.
8. L'achat du pass ne crée aucune dette restaurant et ne déclenche aucun payout. La dette dépend des articles effectivement commandés puis reçus.

### 3.4 Commander et gérer les crédits

`POST /orders` peut être étendu pour distinguer les commandes d'abonnement des commandes Juna. Les services métier Juna doivent rester identifiables et séparés des branches historiques.

Pour une commande Juna :
- Authentifier le client, vérifier son pass, son expiration et l'article dans la sélection achetée.
- Vérifier le restaurant, le plat complet, la variante retenue et la disponibilité réelle, ainsi que le mode de réception autorisé. Rien ne doit permettre d'imposer une livraison à un restaurant qui ne la propose pas.
- Le type déjeuner/dîner ne crée pas, à lui seul, une limite quotidienne. Les éventuelles plages horaires restent une décision explicite, pas une restriction inventée.
- Le client désigne le pass à utiliser. Une commande ne mélange pas implicitement plusieurs pass ou restaurants.
- Réserver atomiquement les crédits et créer la commande avec son snapshot financier. Le contrôle du solde et son changement sont protégés par verrou ou écriture conditionnelle ; jamais de solde négatif sous concurrence.
- Accepter une clé d'idempotence : une réponse réseau perdue puis rejouée ne doit pas réserver deux crédits ou créer deux commandes.
- Même protection pour l'acceptation, le refus et toute annulation autorisée. Le client annule librement avant acceptation ; après acceptation, intervention du support. Refus/annulation et restitution sont atomiques et idempotents. Aucun cron n'annule une commande en attente pour absence de réponse du restaurant.
- La liste d'articles ne diminue pas ; seul le solde disponible diminue. Plusieurs commandes le même jour sont autorisées sans plafond quotidien.

### 3.5 Réception manuelle, auto-confirmation et support

- `POST /orders/:id/confirm-received` : client authentifié propriétaire de la commande, commande Juna acceptée, non annulée et non déjà reçue. Définir explicitement le traitement d'une réclamation ouverte avant d'autoriser une confirmation.
- Poser la réception, son origine et l'éligibilité financière en une transaction. Un replay rend le même résultat sans créer une nouvelle dette ou un nouveau débit de crédit.
- Conserver le mécanisme QR des anciens abonnements. Le justificatif affiché pour une commande Juna ne doit pas devenir un droit pour le restaurant de valider la réception à la place du client.
- Cron de rattrapage : rechercher les commandes dont `autoConfirmAt <= now()`, acceptées, non reçues, non annulées et sans réclamation bloquante ; revérifier ces conditions sous verrou avant confirmation automatique.
- La référence est **`createdAt + 8h`**, jamais `activatedAt + 8h` ou `acceptedAt + 8h`.
- Ne pas limiter la recherche au jour courant : après un redémarrage, traiter aussi les échéances anciennes encore éligibles.
- Afficher l'information sur les huit heures avant validation et conserver l'échéance dans les réponses API. Un rappel supplémentaire peut être programmé ; son délai exact reste à confirmer.
- Une réclamation bloque l'automatisme et la sélection pour versement tant que son traitement le requiert. Sa résolution doit avoir un effet explicite et auditable, pas une auto-validation silencieuse au moment de sa fermeture.
- Acceptation après l'échéance initiale : garde-fou manuel implémenté, sans réception automatique immédiate (§3.13).

### 3.6 Reversement piloté par l'admin (première version)

- Le payout immédiat à l'activation reste propre aux anciens abonnements. Il est interdit pour les commandes Juna.
- **Pas de cron d'envoi des versements Juna à 22h, ni à une autre heure.** L'admin effectue l'action depuis son dashboard. Le regroupement automatique du soir est reporté.
- Le backend expose par restaurant toutes les commandes reçues, non bloquées par une réclamation et non encore réglées, ainsi que le total net dû. Inclure les jours précédents.
- Avant validation, l'admin peut consulter les commandes et le détail du total. Le serveur recalcule le lot depuis les montants figés, jamais depuis un total libre du frontend.
- Sous transaction et verrous, créer le lot et affecter ses commandes ; une commande ne peut appartenir qu'à un lot. Vérifier de nouveau l'éligibilité et l'absence de réclamation bloquante au moment de l'action.
- **Deux actions distinctes, toutes deux disponibles** : déclenchement FeexPay par l'admin (`TRIGGERED`) et confirmation d'un règlement extérieur déjà effectué (`MANUAL`). Ces modes existent pour les abonnements dans `payoutService.adminTriggerPayout()` et `adminConfirmManual()` ; ils sont à adapter aux lots Juna, pas à confondre ni à remplacer par un envoi automatique.
- En cas de déclenchement FeexPay : enregistrer l'intention avant l'appel, figer la destination et le total, puis ne considérer le lot payé qu'après succès vérifié. Une réponse ambiguë reste en réconciliation, sans nouvel envoi automatique.
- En cas de paiement extérieur : exiger montant, référence/justificatif, date effective et identité de l'admin ; ne pas appeler FeexPay. Les permissions et l'audit doivent protéger cette confirmation.
- Un restaurant sans numéro valide conserve sa dette visible ; un échec ou un résultat incertain ne rend pas ses commandes librement payables une deuxième fois dans un autre lot.
- Les jobs de réconciliation vérifient seulement les opérations déjà initiées ; ils ne doivent jamais constituer ou envoyer spontanément un nouveau versement Juna.
- Envoyer la confirmation au restaurant après succès FeexPay vérifié ou confirmation administrative d'un paiement extérieur, selon le mode utilisé. Adapter les notifications administrateur à l'achat du pass, à la réception et au règlement des lots.
- L'automatisation quotidienne pourra être ajoutée plus tard à ce mécanisme, sans l'activer implicitement lors de cette première version.

### 3.7 Routes et contrats à prévoir

Les chemins sont indicatifs et seront alignés sur les conventions du backend ; toutes les mutations sont validées côté serveur.

**Administration** :
- Consultation du catalogue des restaurants et sélection de leurs plats complets pour les offres. La création du plat, sa composition et son prix restent sous la responsabilité du restaurant via les routes `Meal` enrichies.
- Création, liste, détail et modification des offres ; association/retrait d'articles dans leur catalogue commercial.
- Consultation des achats, commandes, réclamations et montants dus ; préparation/détail d'un lot par restaurant et actions admin distinctes de déclenchement FeexPay et de confirmation d'un règlement extérieur, avec idempotence, audit et incidents à vérifier.
- Contrôles du rôle admin/super-admin et journal d'audit des modifications financières.

**Catalogue public et achat authentifié** :
- `GET /juna-offers`, `GET /juna-offers/:id` : catalogue public des offres publiées.
- `POST /juna-offers/:id/purchase` : initier/récupérer un checkout idempotent, pas annoncer un pass acquis avant le succès du paiement.
- Consultation de l'état du checkout/paiement pour reprendre après timeout ou fermeture de l'application.
- `GET /juna-purchases/me`, `GET /juna-purchases/:id` : pass appartenant au client, droits, articles, disponibilité, solde, expiration et historique. Exposer aussi les pass épuisés/expirés pour l'historique.

**Commandes** :
- `POST /orders` étendu : pass, article, quantité éventuelle, mode de réception, clé de requête ; jamais prix ou net restaurant imposés par le client.
- Liste/détail des commandes client et restaurant, séparant clairement abonnement et Juna.
- Acceptation/refus par le restaurant propriétaire ; aucune possibilité d'agir sur la commande d'un autre restaurant.
- Annulation client libre avant acceptation, puis via le support après acceptation ; ouverture/suivi d'une réclamation rattachée à la commande.
- `POST /orders/:id/confirm-received` : propriétaire client uniquement.
- Toutes les réponses Juna doivent distinguer crédits disponibles, réservés et consommés, et exposer l'échéance d'auto-confirmation ainsi que le statut du restaurant.

### 3.8 Frontend (hors périmètre de cette vague)

- Retirer progressivement les parcours de création/achat de nouveaux abonnements et les propositions de formules. Les abonnements déjà acquis restent consultables et utilisables jusqu'à leur fin.
- Admin : sélectionner les **plats complets définis par les restaurants**, puis créer les offres ; prévisualiser leur composition, le prix restaurant actuel et le coût potentiel du pass. Consulter les montants dus et effectuer les reversements depuis le dashboard. Les écrans restent hors de la vague backend, mais leurs routes sont à fournir.
- Client web/mobile : acheter un pass, choisir parmi ses articles déjà composés, commander avec ses crédits, consulter ses commandes et confirmer la réception ou contacter le support.
- Le client ne construit pas un article en sélectionnant séparément plat, jus et dessert.
- Restaurant : enrichir la création/édition des plats pour préciser les éléments inclus et leur prix final ; conserver un parcours de commandes simple, mais adapter l'acceptation/refus, la composition affichée et la consultation des versements groupés. « Aucun changement d'écran » ne peut pas être garanti avec la nouvelle acceptation explicite.
- Présenter clairement validité dès paiement, absence de quota quotidien, absence de prolongation pour les jours sautés et auto-confirmation conditionnelle à huit heures.

### 3.9 Vérifications attendues

- Migration additive sur base de test isolée ; aucun `db push` destructif ou changement direct en production pour valider ce plan.
- Compilation TypeScript et inventaire des lectures `order.subscription`, `payment.order`, `payout.order` rendues optionnelles, y compris emails, exports, notifications, support, listes et détails.
- Paiement réussi, échoué, incertain, webhook précoce/dupliqué/tardif ; un seul pass et une date d'expiration stable. Montant et rattachement vérifiés côté FeexPay.
- Offre ou promotion modifiée pendant/après l'achat : respect du prix du pass, de sa durée et des crédits accordés. Hausse du prix restaurant après achat du pass : nouvelle commande au prix actuel, ancienne commande inchangée et net calculé sur le snapshot de chaque commande.
- Commandes chez deux restaurants avec un même pass ; article complet consommant un crédit ; mêmes articles commandables plusieurs fois ; tous les crédits utilisables le même jour.
- Isolation entre utilisateurs et restaurants, composition renseignée par le restaurant, disponibilité des plats, prix serveur et modes de réception effectivement autorisés.
- Commandes concurrentes sur le dernier crédit, reprise après réponse perdue, refus/annulations simultanés et restitution unique, y compris après expiration.
- Acceptation seule ne déclenchant aucun payout ; réception client et automatique concurrentes produisant un seul résultat.
- Auto-confirmation calculée depuis la commande ; jamais sur commande non acceptée, refusée, annulée ou sous réclamation ; courses entre réception, réclamation et annulation ; rattrapage après redémarrage. Absence de réponse pendant plus de 30 minutes et plus de huit heures : ni annulation automatique ni réception automatique ; crédits réservés jusqu'à décision autorisée.
- Lot admin regroupant plusieurs commandes d'un restaurant, dettes anciennes visibles, deux actions admin simultanées, résultat de virement incertain sans doublon, numéro manquant et reprise contrôlée d'un lot en échec. Vérifier qu'aucun cron ne lance un nouveau reversement Juna sans action admin. Tester les deux modes admin et leurs preuves de confirmation, y compris la concurrence entre un déclenchement FeexPay et une confirmation extérieure : un lot payé, en cours ou incertain ne doit pas pouvoir être réglé une deuxième fois.
- Non-régression : paiements/activation/payouts et abonnements historiques, ainsi que routage du webhook partagé avec QResto.
- Exercice HTTP complet avec FeexPay simulé, sans débit ni virement réel, avant validation du backend. Les essais de paiement réels éventuels seront distincts.

### 3.10 Points encore ouverts et paramètres proposés

Les décisions confirmées en section 2 ne sont pas à redemander. En particulier : pas d'annulation automatique faute de réponse, organisation directe livraison/retrait, prix restaurant actuel à chaque nouvelle commande, annulation libre avant acceptation puis support, et reversements humains depuis le dashboard au lancement, avec les deux modes `TRIGGERED` (FeexPay) et `MANUAL` (règlement extérieur).

**Précisions encore nécessaires** :

1. **Acceptation après huit heures** : le garde-fou conservateur de la première version est implémenté (§3.13) : commande acceptée mais réception uniquement explicite, sans nouvelle échéance automatique. Une éventuelle autre politique commerciale pourra être décidée plus tard.
2. **Changement de composition** : la hausse de prix est tranchée (prix actuel pour la nouvelle commande). Le retrait d'un plat est désormais tranché et implémenté (§3.15) : un retrait décidé par Juna ne concerne que les prochains achats, un plat devenu indisponible/supprimé par le restaurant est signalé sans jamais consommer de crédit, et une indisponibilité réellement bloquante passe par une décision support explicite (prolongation implémentée ; remplacement et remboursement restent à documenter puis construire avant d'être promis à un client). Les commandes déjà passées restent figées.
3. **Résolution d'une réclamation** : actions explicites implémentées pour la première version (§3.13, étendues en §3.15) : clôture sans changement de commande, réception confirmée par le support, annulation avant réception avec restitution, ou prolongation de la validité du pass. Aucun remboursement automatique d'un repas déjà reçu ou reversé n'est ajouté.

**Paramètres techniques/fonctionnels proposés mais pas encore validés** :

- Durée en `validityDays × 24h` glissantes depuis le paiement confirmé, plutôt qu'une échéance de fin de journée locale.
- Commission de 5 % arrondie au franc le plus proche par unité, net restaurant égal au prix actuel figé moins la commission. Les lots additionnent ces montants, sans nouveau calcul depuis le catalogue.
- Rappel supplémentaire à sept heures si la commande est acceptée et non reçue ; l'information initiale avant commande est déjà obligatoire.
- Plusieurs unités du même plat dans une commande, une unité coûtant un crédit ; chaque commande reste liée à un restaurant et à un pass. L'utilisation de tous les crédits le même jour est déjà validée.
- Pour les plats à prix variable, sélectionner un plat/une variante avec prix final exact fixé par le restaurant ; jamais un prix décidé par l'admin.

Le partage éventuel d'un même plat entre plusieurs offres peut être pris en charge techniquement. Les politiques d'indisponibilité prolongée et d'éventuels remboursements du pass doivent être explicites avant commercialisation ; aucun nouveau remboursement automatique n'est considéré comme validé. L'heure d'un éventuel versement automatique quotidien n'est plus un point bloquant : cette automatisation est hors de la première version.

### 3.11 Corrections de fondation réalisées avant le paiement du pass

- `Meal.includedItems` est pris en charge par la création et la modification du catalogue restaurant : libellé non vide, quantité entière positive éventuelle, tableau borné ; omission conserve, `[]` vide et `null` à la modification efface.
- Les offres sont créées en brouillon (`isActive: false`). Ajouter les plats puis publier via `PATCH`. Une offre vide ne peut pas être publiée ; dépublier avant de retirer son dernier plat. Les mutations d'une offre sont sérialisées par verrou de ligne.
- V1 : seuls les plats **FIXED**, actifs, avec prix final entier XOF et restaurant approuvé, du type déjeuner/dîner de l'offre, sont éligibles. Les variantes et fourchettes ne sont pas vendues au prix « à partir de » ; leur support explicite pourra être ajouté ensuite.
- `JunaCheckoutService.prepare(userId, offerId, clientRequestId)` prépare seulement l'intention locale idempotente, avec montant, crédits/bonus, durée et **sélection des plats figés**. Le futur service d'achat doit appeler cette méthode avant tout appel FeexPay. Ce service ne débite rien, ne crée pas de paiement et n'émet pas encore de pass.
- `itemsSnapshot` représente les droits achetés ; `priceAtCheckout` y est informatif. Le futur service de commande devra relire le prix restaurant courant et appeler `buildJunaOrderMealSnapshot()` dans sa transaction pour figer restaurant, nom, composition, prix unitaire et quantité. Il devra aussi enregistrer sa commission et son net calculés, réserver les crédits et utiliser `junaClientRequestId` pour les reprises. La politique d'arrondi reste à confirmer.
- La restitution du chemin d'annulation existant se fonde sur le mouvement `RESERVED` réel de la commande, jamais sur un crédit ajouté arbitrairement ou un débit pris une deuxième fois.
- Le webhook, la consultation de statut et la réconciliation du service des abonnements excluent les paiements de checkout Juna, y compris leurs callbacks déjà terminaux. Le futur aiguilleur vers le service Juna reste à implémenter ; une référence Juna n'est pas traitée comme un paiement d'abonnement.
- Nouvelle migration additive `20261220220000_juna_foundations` : snapshots, unicité de requête commande par client, brouillons par défaut et montants des nouvelles tables Juna en entiers XOF. Elle refuse de convertir silencieusement d'éventuels montants fractionnaires ou hors plage. Les colonnes financières historiques des abonnements ne changent pas.
- Les checkouts antérieurs sans snapshot ne doivent pas être payés à partir de l'offre courante : `prepare()` refuse leur reprise afin qu'ils soient vérifiés explicitement.

### 3.12 Numérotation et intention originale de commande

- Le générateur commun de numéros consomme la séquence PostgreSQL `order_number_seq` via le client Prisma fourni (transactionnel pour Juna). Les abonnements utilisent le même générateur, sans modification de leur parcours métier.
- La migration `20261221000000_order_sequence_and_juna_request_snapshot` initialise la séquence au-dessus du plus grand suffixe numérique existant, sous verrou pendant l'initialisation. Aucun numéro historique n'est réécrit. Suppressions et transactions annulées peuvent laisser des trous : c'est attendu et ne provoque aucune réutilisation.
- Le retry Juna sur une collision exceptionnelle d'un numéro importé reste borné ; chaque tentative consomme une nouvelle valeur, au lieu de recalculer `count()+1`.
- Chaque nouvelle commande conserve `junaRequestSnapshot` (version 1) : pass, plat demandé, quantité, mode et informations de réception normalisés. Le rejeu compare cette intention figée, jamais la clé étrangère `mealId` susceptible de devenir nulle après suppression du plat.
- Le même jeton et la même intention renvoient la commande existante, même après suppression du plat. Le même jeton avec une intention différente renvoie `JUNA_ORDER_REQUEST_CONFLICT`, y compris lors de courses entre deux pass.
- Les commandes Juna existantes sont rétroremplies lorsque leurs identifiants et leur quantité sont encore disponibles. Si le plat avait déjà été supprimé avant la migration, ne pas deviner son identité : un rejeu exige une vérification explicite (`JUNA_ORDER_REQUEST_UNVERIFIABLE`) et ne réserve aucun crédit supplémentaire.
- Cette évolution nécessite l'exécution de la migration SQL, notamment pour créer la séquence ; une simple génération du client Prisma ne suffit pas.


### 3.13 Réception, réclamations et sécurité du cron

**Acceptation tardive** : le restaurant peut toujours accepter une commande restée en attente ; il n'existe pas d'annulation automatique faute de réponse. Si `acceptedAt > autoConfirmAt`, le système pose un blocage d'auto-confirmation et laisse la réception au client ou au support. Il ne déclare pas le repas reçu immédiatement et ne déplace pas les huit heures vers l'acceptation. Les vraies commandes anciennes acceptées avant leur échéance restent rattrapables après redémarrage.

**Parcours de réclamation API** (premier périmètre : commandes Juna) :
- `POST /api/v1/tickets` authentifié : `orderId`, `category`, `subject`, `description`. Seul le client propriétaire peut ouvrir une réclamation sur sa commande Juna non annulée, y compris après réception pour signaler un incident. Une réclamation après un versement réussi ne rappelle pas automatiquement l'argent déjà envoyé.
- `GET /api/v1/tickets/me` : tickets du client ; `GET /api/v1/tickets/:id` : propriétaire ou admin uniquement, avec messages d'audit des décisions.
- `GET /api/v1/tickets/admin` : liste admin, filtrable par statut. Les listes acceptent `page` et `limit` (20 par défaut, 100 maximum).
- `POST /api/v1/tickets/:id/resolve` : admin ou super-admin, avec `action` et `note` explicite. Le client ne peut pas décider de sa propre restitution après acceptation.

**Décisions support** :
- `NO_ORDER_CHANGE` : ferme le ticket sans déclarer le repas reçu, sans rendre les crédits et sans libérer les blocages automatiques/financiers. Le client peut ensuite confirmer explicitement une réception non encore confirmée ; l'admin peut aussi enregistrer une décision finale ultérieure.
- `CONFIRM_RECEIVED` : confirme explicitement la réception (`SUPPORT`) et libère le blocage financier si aucun autre ticket actif ne bloque la commande. Si la réception existait déjà avant la réclamation, sa date/source d'origine restent inchangées ; la décision de maintien est auditée et libère le blocage.
- `CANCEL_ORDER` : annule une commande non encore reçue, en attente ou acceptée, et restitue la réservation réelle une seule fois. Refus si la commande est déjà reçue ou rattachée à un versement. Ces cas financiers demandent une procédure de contrôle distincte, pas un remboursement automatique.
- Les décisions et leurs notes sont enregistrées avec l'admin, la date et un message d'audit. Un rejeu identique n'ajoute ni restitution ni message. Une décision finale ne peut pas être remplacée par une décision contradictoire.

**Blocages durables et transactions** :
- L'ouverture d'une réclamation pose `junaAutoConfirmBlockedAt` et `junaPayoutBlockedAt`. Fermer un ticket ne supprime pas ces marqueurs.
- Le client ne peut pas confirmer une réception tant qu'un ticket `OPEN`, `IN_PROGRESS` ou `ESCALATED` demeure ouvert. Après clôture, sa première confirmation explicite peut terminer le repas et libérer le blocage financier. Le simple rejeu d'une réception antérieure à une nouvelle réclamation ne libère pas ce nouveau blocage.
- Création de ticket, décisions support, réception, annulation et cron prennent tous le verrou de la commande avant les mutations. Les futures actions de versement doivent utiliser ce même ordre de verrouillage.
- Le futur service de lots ne doit sélectionner/valider que des commandes reçues avec `junaPayoutBlockedAt = null` et sans réclamation active, y compris lors de l'envoi/confirmation manuelle d'un lot déjà préparé. Cette vérification ne peut pas rester limitée à la création du lot.

**Sélection du cron** : exclure les blocages, les acceptations tardives et tout historique de ticket dès la requête, avant `take`. Trier par échéance puis ID et revérifier sous verrou. Ainsi, 100 tickets bloqués n'occupent pas indéfiniment les 100 places du lot. L'historique de ticket protège aussi les anciennes lignes insérées avant le nouveau parcours API.

La migration `20261221010000_juna_receipt_and_claim_holds` pose les blocages conservateurs sur les anciennes acceptations tardives et les commandes Juna ayant un historique de support, sans modifier le cycle des abonnements. Les écrans clients et admin devront ensuite être branchés à ces routes ; cette livraison reste backend uniquement. Le pilotage des lots de versement reste la prochaine étape.

### 3.14 Réconciliation des lots autorisés par l'admin

Le démarrage des jobs enregistre désormais `junaPayoutLotService.reconcilePendingLots()` toutes les minutes, fuseau UTC, avec isolation des erreurs. Il ne constitue pas de nouveaux lots et ignore les lots créés mais non encore décidés par l'admin (`MANUAL` en attente).

Seuls les lots explicitement autorisés en `TRIGGERED` sont repris : une intention encore jamais envoyée peut effectuer son premier envoi après le crash ; une tentative déjà en `PROCESSING` ou au résultat incertain est recherchée dans l'historique et vérifiée par statut, sans nouvel appel d'envoi. Cela ne rétablit pas un reversement automatique du soir.

Avant la première émission, la reprise revérifie les commandes et leurs blocages sous verrou. Les actions de déclenchement et de confirmation extérieure relisent aussi le lot après avoir verrouillé ses commandes puis le lot lui-même, afin qu'une ancienne lecture ne puisse pas écraser un envoi en cours ou un règlement déjà confirmé.

### Notifications et emails Juna

- Achat confirmé : notification du client et emails client/admin. Aucun restaurant n'est destinataire d'un achat de pass multi-restaurants.
- Réception confirmée (client, automatique ou support) : notifications client/restaurant et emails client/restaurant/admin. Le message distingue la réception du repas du règlement effectif.
- Lot réglé : notification restaurant et emails restaurant/admin, après confirmation FeexPay ou déclaration manuelle. Le montant, le mode, la référence et les commandes concernées sont précisés.
- Les notifications et les livraisons d'emails sont enregistrées dans la transaction de l'événement. Une clé unique évite de les recréer sur rejeu. Aucun appel Brevo n'est réalisé dans la transaction financière.
- La file `juna_email_deliveries` est reprise au démarrage puis toutes les 15 minutes, sans log si elle est vide. Chaque destinataire dispose de son propre bail et de sa propre reprise. La clé d'idempotence Brevo reste la même sur les reprises, dans la fenêtre garantie par Brevo.
- Configuration existante : `PAYMENT_NOTIFICATIONS_ENABLED=true`, `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `BREVO_SENDER_NAME`. L'adresse admin vient de `PAYMENT_NOTIFICATION_EMAIL`, par défaut `n969601@gmail.com`. Les notifications dans l'application restent actives lorsque l'envoi d'emails est désactivé.
- Cette migration ne renvoie pas rétroactivement les événements antérieurs à son déploiement.

### Précisions sur le règlement des lots

Un règlement manuel doit correspondre exactement à la somme des lignes du lot ; aucun règlement partiel ne solde le lot. La date `attemptStartedAt` est enregistrée lors du passage en `PROCESSING`, juste avant l'appel réseau. La recherche dans l'historique FeexPay et le délai d'incertitude utilisent cette date, même si le lot a été constitué plusieurs jours avant. Une tentative historique incertaine sans date d'initiation ni référence est signalée `INITIATION_TIME_UNKNOWN`, sans nouvel envoi automatique. Une nouvelle tentative explicitement autorisée après un rejet certain reçoit une nouvelle date d'initiation.

### 3.15 Montants Juna en entiers, disponibilité des plats et prolongation du pass

**Montants entiers** : `orders`, `payments` et `payouts` sont partagées avec les abonnements (encore en `Float`) et ne sont pas converties. Une contrainte `CHECK` scope la règle aux seules lignes Juna (`junaPurchaseId`/`junaCheckoutId` non nul pour orders/payments, `orderId` nul pour un lot) : tout montant Juna non entier est refusé à l'écriture, sans jamais contraindre ni arrondir une ligne d'abonnement. Migration `20261221040000_juna_integer_amounts`, vérifiée sans donnée existante en violation avant application. Une migration séparée pour l'historique des abonnements reste à préparer après vérification de leurs données, hors de ce lot de travail.

**Retrait d'un plat** :
- Décidé par Juna (retiré de l'offre) : ne concerne que les prochains achats. `itemsSnapshot` reste la seule source des droits d'un pass déjà acheté ; retirer un plat de l'offre courante ne le retire jamais des pass déjà vendus et n'affecte jamais sa disponibilité réelle.
- Devenu indisponible ou supprimé par le restaurant (plat désactivé ou retiré de son catalogue) : `GET /juna/purchases/me` et `GET /juna/purchases/:id` signalent chaque plat du pass avec `available` (recalculé depuis le `Meal` réel, jamais depuis l'offre). La commande d'un plat indisponible est refusée (`JUNA_MEAL_UNAVAILABLE`) avant toute réservation de crédit.
- Si l'indisponibilité empêche réellement l'usage du pass : le support dispose d'une nouvelle décision de résolution de réclamation, `EXTEND_VALIDITY` (prolongation en jours, requise dans la décision), qui recule `expiresAt` depuis son échéance actuelle, jamais depuis aujourd'hui, sans confirmer ni annuler la commande à l'origine de la réclamation. Remplacement accepté par le client et remboursement restent à documenter clairement puis à implémenter avant d'être promis à un client — aucun des deux n'est construit par cette livraison.

Routes ajoutées : `GET /juna/purchases/:id` (propriétaire uniquement, mêmes droits figés que `/me`, enrichis de la disponibilité).


### Renforcement des montants et du traitement des prolongations

- Les contraintes SQL des lignes Juna imposent des francs CFA entiers entre 0 et 2 147 483 647 inclus. Elles excluent explicitement, par leurs bornes, les montants négatifs, `NaN`, `Infinity` et `-Infinity`. Les règles métier peuvent imposer un minimum supérieur à zéro selon l'opération. Les lignes d'abonnement conservent leur comportement existant. Aucune donnée financière n'est arrondie automatiquement par la migration.
- La prolongation est limitée à un entier de 1 à 365 jours, validé aussi au niveau service. Son audit conserve le nombre de jours et les échéances avant/après. Rejouer la même résolution ne prolonge pas une seconde fois.
- Une résolution `EXTEND_VALIDITY` conserve les blocages de la commande ; le support peut ensuite la résoudre explicitement par `CONFIRM_RECEIVED` ou `CANCEL_ORDER`, avec les contrôles habituels sur la réception, les réclamations et les versements. Cette seconde décision ne modifie plus l'échéance du pass.
