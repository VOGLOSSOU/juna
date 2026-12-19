# Contrat d'API Back-End — Juna QResto

Ce document recense l'intégralité des routes HTTP REST, du canal temps réel et des règles métier que le back-end doit exposer pour que le front-end **Juna QResto** soit 100 % fonctionnel en remplaçant la couche mock (`VITE_USE_MOCKS=false`).

Il est directement aligné sur les contrats TypeScript et règles implémentés dans le front-end :
- Interfaces de services : [`src/services/types.ts`](../src/services/types.ts)
- Modèles de domaine : [`src/types/domain.ts`](../src/types/domain.ts)
- Machine à états : [`src/domain/stateMachine.ts`](../src/domain/stateMachine.ts)
- Implémentation de référence (mock) : [`src/services/mock/services.ts`](../src/services/mock/services.ts)

---

## Table des matières

1. [Conventions générales & Sécurité](#1-conventions-générales--sécurité)
2. [Inventaire récapitulatif des routes (Vue rapide)](#2-inventaire-récapitulatif-des-routes-vue-rapide)
3. [Authentification (`AuthService`)](#3-authentification-authservice)
4. [Restaurant & Menu (`MenuService`)](#4-restaurant--menu-menuservice)
5. [Tables & Sessions (`TableService`)](#5-tables--sessions-tableservice)
6. [Commandes / Tournées (`OrderService`)](#6-commandes--tournées-orderservice)
7. [Paiements, FeexPay & Reçus (`PaymentService`)](#7-paiements-feexpay--reçus-paymentservice)
8. [Gestion du Personnel (`StaffService`)](#8-gestion-du-personnel-staffservice)
9. [Synchronisation Temps Réel (`RealtimeService`)](#9-synchronisation-temps-réel-realtimeservice)
10. [Machines à états & Règles métier critiques](#10-machines-à-états--règles-métier-critiques)
11. [Modèles de données (Schémas JSON / TypeScript)](#11-modèles-de-données-schémas-json--typescript)
12. [Points d'attention pour le branchement Front ↔ Back](#12-points-dattention-pour-le-branchement-front--back)

---

## 1. Conventions générales & Sécurité

- **Préfixe de base :** `/api/v1` (configurable côté front via une future variable `VITE_API_BASE_URL`).
- **Format d'échange :** `Content-Type: application/json` (sauf l'upload d'image en `multipart/form-data`).
- **Dates & heures :** chaînes ISO 8601 UTC (ex. `2026-12-13T14:30:00.000Z`).
- **Montants :** toujours exprimés en **entiers FCFA** (`number`, sans décimales).
- **Authentification :** `Authorization: Bearer <token>` (JWT ou token opaque de session) pour toutes les routes protégées.
- **Rôles staff :**
  - `kitchen` : accès Cuisine (`/cuisine`)
  - `staff` : accès Caisse / Serveur (`/salle`)
  - `admin` : accès complet (`Administration` + `Cuisine` + `Caisse / Serveur`)
  - **Client (public) :** aucune authentification ni compte requis (accès par scan QR `/r/:slug/t/:tableNumber`).
- **Isolation par restaurant (`:slug`) :** toutes les ressources métier sont rattachées à un restaurant identifié par son `slug` (ex. `chez-awa`). Pour les routes authentifiées (`kitchen`, `staff`, `admin`), le serveur doit vérifier que l'utilisateur connecté appartient bien au restaurant `:slug`.
- **Format d'erreur recommandé :**
  Le front-end lit directement `error.message` pour l'afficher à l'utilisateur (toasts, bandeaux, formulaires). Retourner systématiquement un JSON lisible en français :
  ```json
  {
    "message": "Message explicite en français affiché à l'utilisateur",
    "code": "OPTIONAL_MACHINE_CODE",
    "fieldErrors": {
      "email": "Un compte avec cet email existe déjà."
    }
  }
  ```
- **Codes HTTP standards :**
  - `200 OK` / `201 Created` / `204 No Content`
  - `400 Bad Request` / `422 Unprocessable Entity` (validation des entrées)
  - `401 Unauthorized` (token manquant, invalide ou expiré, ou mauvais identifiants au login)
  - `403 Forbidden` (rôle insuffisant, compte désactivé, ou action interdite sur compte admin)
  - `404 Not Found` (restaurant, table, catégorie, plat, commande, session ou compte introuvable)
  - `409 Conflict` (violation de machine à états ou doublon d'unicité : table déjà existante, email déjà utilisé, catégorie non vide, table déjà payée…)

---

## 2. Inventaire récapitulatif des routes (Vue rapide)

Total : **35 routes REST applicatives** (mappées 1-pour-1 sur les 6 services front-end), **1 webhook FeexPay**, **1 canal temps réel (WebSocket / SSE)** et **1 route santé**.

| # | Domaine | Méthode | Endpoint | Accès / Rôles | Méthode Front (`src/services/types.ts`) |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 1 | Auth | `POST` | `/api/v1/auth/login` | Public | `auth.login` |
| 2 | Auth | `POST` | `/api/v1/auth/logout` | `kitchen`, `staff`, `admin` | `auth.logout` |
| 3 | Auth | `GET` | `/api/v1/auth/session` | `kitchen`, `staff`, `admin` | `auth.getSession` |
| 4 | Menu | `GET` | `/api/v1/restaurants/:slug` | Public | `menu.getRestaurant` |
| 5 | Menu | `GET` | `/api/v1/restaurants/:slug/categories` | Public | `menu.getCategories` |
| 6 | Menu | `POST` | `/api/v1/restaurants/:slug/categories` | `admin` | `menu.createCategory` |
| 7 | Menu | `PATCH` | `/api/v1/restaurants/:slug/categories/:categoryId` | `admin` | `menu.updateCategory` |
| 8 | Menu | `DELETE` | `/api/v1/restaurants/:slug/categories/:categoryId` | `admin` | `menu.deleteCategory` |
| 9 | Menu | `GET` | `/api/v1/restaurants/:slug/dishes` | Public | `menu.getDishes` |
| 10 | Menu | `POST` | `/api/v1/restaurants/:slug/dishes` | `admin` | `menu.createDish` |
| 11 | Menu | `PATCH` | `/api/v1/restaurants/:slug/dishes/:dishId` | `admin` | `menu.updateDish` |
| 12 | Menu | `PATCH` | `/api/v1/restaurants/:slug/dishes/:dishId/availability` | `admin` | `menu.toggleDishAvailability` |
| 13 | Menu | `DELETE` | `/api/v1/restaurants/:slug/dishes/:dishId` | `admin` | `menu.deleteDish` |
| 14 | Menu | `POST` | `/api/v1/uploads/dishes` | `admin` | `menu.uploadDishImage` |
| 15 | Tables | `GET` | `/api/v1/restaurants/:slug/tables` | `staff`, `admin` | `table.getTables` |
| 16 | Tables | `GET` | `/api/v1/restaurants/:slug/tables/:tableNumber` | Public | `table.getTable` |
| 17 | Tables | `GET` | `/api/v1/restaurants/:slug/tables/:tableNumber/session` | Public | `table.getActiveSession` |
| 18 | Tables | `POST` | `/api/v1/restaurants/:slug/tables/:tableNumber/request-bill` | Public | `table.requestBill` |
| 19 | Tables | `POST` | `/api/v1/restaurants/:slug/tables/:tableNumber/release` | `staff`, `admin` | `table.releaseTable` |
| 20 | Tables | `POST` | `/api/v1/restaurants/:slug/tables` | `admin` | `table.createTable` |
| 21 | Tables | `PATCH` | `/api/v1/restaurants/:slug/tables/:tableId` | `admin` | `table.updateTableNumber` |
| 22 | Tables | `DELETE` | `/api/v1/restaurants/:slug/tables/:tableNumber` | `admin` | `table.deleteTable` |
| 23 | Commandes | `GET` | `/api/v1/restaurants/:slug/orders/active` | `kitchen`, `staff`, `admin` | `order.getActiveOrders` |
| 24 | Commandes | `GET` | `/api/v1/restaurants/:slug/tables/:tableNumber/orders` | Public | `order.getOrdersForTable` |
| 25 | Commandes | `POST` | `/api/v1/restaurants/:slug/tables/:tableNumber/orders` | Public | `order.createOrder` |
| 26 | Commandes | `PATCH` | `/api/v1/restaurants/:slug/orders/:orderId/status` | `kitchen`, `staff`, `admin` | `order.updateOrderStatus` |
| 27 | Commandes | `POST` | `/api/v1/restaurants/:slug/orders/:orderId/cancel` | `staff`, `admin` | `order.cancelOrder` |
| 28 | Paiements | `POST` | `/api/v1/restaurants/:slug/tables/:tableNumber/payments/feexpay` | Public | `payment.payWithFeexPay` |
| 29 | Paiements | `POST` | `/api/v1/restaurants/:slug/tables/:tableNumber/payments/counter` | `staff`, `admin` | `payment.markPaidAtCounter` |
| 30 | Paiements | `GET` | `/api/v1/restaurants/:slug/payments/daily` | `admin` | `payment.getDailyPayments` |
| 31 | Paiements | `GET` | `/api/v1/restaurants/:slug/sessions/:sessionId/receipt` | Public | `payment.getReceiptForSession` |
| 32 | Personnel | `GET` | `/api/v1/restaurants/:slug/staff` | `admin` | `staff.getStaffAccounts` |
| 33 | Personnel | `POST` | `/api/v1/restaurants/:slug/staff` | `admin` | `staff.createStaffAccount` |
| 34 | Personnel | `PATCH` | `/api/v1/restaurants/:slug/staff/:staffId` | `admin` | `staff.updateStaffAccount` |
| 35 | Personnel | `PATCH` | `/api/v1/restaurants/:slug/staff/:staffId/toggle-active` | `admin` | `staff.toggleStaffActive` |
| W1 | Webhook | `POST` | `/api/v1/webhooks/feexpay` | Serveur FeexPay | *(Callback asynchrone)* |
| RT | Temps réel | `WSS` | `/api/v1/ws?restaurantSlug=:slug` *(ou SSE)* | Public (filtré) / Staff | `realtime.subscribe` |
| H1 | Santé | `GET` | `/api/v1/health` | Public | *(Monitoring / infra)* |

> **Note :** `auth.getDemoAccounts()` est strictement réservé au mode mock front-end (`VITE_USE_MOCKS=true`) et ne nécessite aucune route API en production. De même, la génération des QR codes et le panier brouillon sont gérés 100 % côté navigateur.

---

## 3. Authentification (`AuthService`)

### 3.1 `POST /api/v1/auth/login`
Authentifie un membre du personnel (`kitchen`, `staff` ou `admin`).

- **Accès :** Public
- **Body (`LoginCredentials`) :**
  ```json
  {
    "email": "cuisine@chezawa.bj",
    "password": "secret"
  }
  ```
- **Règles & validations :**
  - `email` nettoyé (`trim().toLowerCase()`), format email valide.
  - `password` vérifié contre le hash stocké (bcrypt/argon2).
  - Si email inconnu ou mot de passe incorrect → `401 Unauthorized` : `"Email ou mot de passe incorrect."`
  - Si `account.active === false` → `403 Forbidden` : `"Ce compte est désactivé. Contactez le gérant."`
- **Réponse `200 OK` (`AuthSession`) :**
  ```json
  {
    "user": {
      "id": "staff-kitchen-1",
      "restaurantId": "resto-chez-awa",
      "name": "Koffi Mensah",
      "email": "cuisine@chezawa.bj",
      "role": "kitchen",
      "active": true,
      "createdAt": "2026-11-25T09:00:00.000Z"
    },
    "token": "eyJhbGciOiJIUzI1NiIs..."
  }
  ```
  > Ne **jamais** inclure le champ `password` ou son hash dans `user`.

### 3.2 `POST /api/v1/auth/logout`
Révoque la session / le token courant côté serveur (si liste de révocation ou sessions persistées).

- **Accès :** `kitchen`, `staff`, `admin`
- **Réponse `204 No Content`**

### 3.3 `GET /api/v1/auth/session`
Restaure et valide la session courante au chargement de l'application (`AuthProvider`).

- **Accès :** `kitchen`, `staff`, `admin`
- **Règles :**
  - Vérifie le Bearer token.
  - Vérifie en base que le compte existe toujours et que `active === true`. Si le compte a été désactivé par le gérant pendant sa session, renvoyer `401` / `403` afin que le front invalide la session.
- **Réponse `200 OK` (`AuthSession`) :** identique à `/auth/login`.
- **Réponse `401 Unauthorized` :** si absent, invalide ou expiré.

---

## 4. Restaurant & Menu (`MenuService`)

### 4.1 `GET /api/v1/restaurants/:slug`
Récupère les informations publiques d'un restaurant à partir de son `slug` (utilisé au scan QR et sur les écrans staff/admin).

- **Accès :** Public
- **Réponse `200 OK` (`Restaurant`) :**
  ```json
  {
    "id": "resto-chez-awa",
    "slug": "chez-awa",
    "name": "Chez Awa",
    "currency": "FCFA"
  }
  ```
- **Erreurs :** `404 Not Found` si le `slug` n'existe pas (l'UI affiche l'écran « Restaurant introuvable »).

### 4.2 `GET /api/v1/restaurants/:slug/categories`
Liste toutes les catégories du menu triées par `position` croissante.

- **Accès :** Public
- **Réponse `200 OK` (`Category[]`) :**
  ```json
  [
    {
      "id": "cat-plats",
      "restaurantId": "resto-chez-awa",
      "name": "Plats",
      "position": 1
    }
  ]
  ```

### 4.3 `POST /api/v1/restaurants/:slug/categories`
Crée une nouvelle catégorie de menu.

- **Accès :** `admin`
- **Body (`CreateCategoryInput`) :**
  ```json
  {
    "name": "Entrées"
  }
  ```
- **Validations :**
  - `name` obligatoire (non vide après `trim()`).
  - Unicité du nom (insensible à la casse) dans le restaurant → `409 Conflict` (`"Une catégorie portant ce nom existe déjà."`).
  - `position` calculée automatiquement à `max(position) + 1` (ou `1` si première catégorie).
- **Réponse `201 Created` :** `Category`
- **Événement temps réel émis :** `menu.updated`

### 4.4 `PATCH /api/v1/restaurants/:slug/categories/:categoryId`
Renomme une catégorie et/ou met à jour sa position dans le menu.

- **Accès :** `admin`
- **Body (`UpdateCategoryInput`) :**
  ```json
  {
    "name": "Plats chauds",
    "position": 2
  }
  ```
  *(Tous les champs sont optionnels.)*
- **Note importante :** dans [`AdminMenuSection.tsx`](../src/features/admin/AdminMenuSection.tsx), lors du réordonnancement (`↑` / `↓`), le front envoie deux appels `updateCategory` successifs pour échanger la `position` de deux catégories voisines. La contrainte BDD sur `(restaurantId, position)` ne doit donc **pas** bloquer un échange temporaire (ou gérer les doublons de position proprement sans erreur 500).
- **Validations :**
  - Si `name` fourni : non vide après `trim()`, unique (insensible à la casse) hors `categoryId` → `409 Conflict`.
- **Réponse `200 OK` :** `Category` (`404` si introuvable)
- **Événement temps réel émis :** `menu.updated`

### 4.5 `DELETE /api/v1/restaurants/:slug/categories/:categoryId`
Supprime une catégorie vide.

- **Accès :** `admin`
- **Règle métier :** refuser la suppression si au moins un plat référence `categoryId` → `409 Conflict` (`"Impossible de supprimer une catégorie contenant des plats."`).
- **Réponse `204 No Content`** (`404` si introuvable)
- **Événement temps réel émis :** `menu.updated`

### 4.6 `GET /api/v1/restaurants/:slug/dishes`
Liste **tous** les plats du restaurant (disponibles et épuisés).

- **Accès :** Public
- **Important :** ne pas filtrer `available = true` côté back-end. Les plats épuisés (`available: false`) doivent être retournés afin d'être affichés grisés avec le badge `Épuisé` côté client.
- **Réponse `200 OK` (`Dish[]`) :**
  ```json
  [
    {
      "id": "dish-riz-poulet",
      "restaurantId": "resto-chez-awa",
      "categoryId": "cat-plats",
      "name": "Riz au gras & Poulet braisé",
      "description": "Riz parfumé aux tomates et épices douces...",
      "priceFcfa": 3500,
      "imageUrl": "https://cdn.juna.app/dishes/riz-poulet.jpg",
      "available": true
    }
  ]
  ```

### 4.7 `POST /api/v1/restaurants/:slug/dishes`
Crée un nouveau plat.

- **Accès :** `admin`
- **Body (`CreateDishInput`) :**
  ```json
  {
    "categoryId": "cat-plats",
    "name": "Riz au gras & Poulet braisé",
    "description": "Riz parfumé aux tomates et épices douces.",
    "priceFcfa": 3500,
    "imageUrl": "https://cdn.juna.app/uploads/dish-123.jpg",
    "available": true
  }
  ```
- **Validations :**
  - `name` et `description` obligatoires (non vides après `trim()`).
  - `priceFcfa` entier strictement positif (`> 0`).
  - `categoryId` doit exister et appartenir au restaurant `:slug`.
  - `imageUrl` obligatoire (non vide).
  - `available` par défaut à `true`.
- **Réponse `201 Created` :** `Dish`
- **Événement temps réel émis :** `menu.updated`

### 4.8 `PATCH /api/v1/restaurants/:slug/dishes/:dishId`
Modifie un plat existant.

- **Accès :** `admin`
- **Body (`UpdateDishInput`) :** tous champs optionnels (`categoryId`, `name`, `description`, `priceFcfa`, `imageUrl`, `available`).
- **Réponse `200 OK` :** `Dish` (`404` si introuvable)
- **Événement temps réel émis :** `menu.updated`

### 4.9 `PATCH /api/v1/restaurants/:slug/dishes/:dishId/availability`
Bascule en un clic la disponibilité d'un plat (`Disponible` ↔ `Épuisé`).

- **Accès :** `admin`
- **Body :** aucun requis (le serveur inverse `dish.available = !dish.available`), ou `{ "available": boolean }` optionnel.
- **Réponse `200 OK` :** `Dish` (`404` si introuvable)
- **Événement temps réel émis :** `menu.updated` avec `payload: { "dishId": "...", "available": false }`

### 4.10 `DELETE /api/v1/restaurants/:slug/dishes/:dishId`
Supprime un plat du catalogue.

- **Accès :** `admin`
- **Intégrité historique :** les lignes de commandes (`OrderItem`) et reçus (`Receipt`) conservent un snapshot `dishName` et `unitPriceFcfa`. La suppression d'un plat ne doit pas bloquer ni casser l'historique des commandes/paiements existants.
- **Réponse `204 No Content`** (`404` si introuvable)
- **Événement temps réel émis :** `menu.updated`

### 4.11 `POST /api/v1/uploads/dishes`
Téléverse une photo de plat et retourne son URL publique.

- **Accès :** `admin`
- **Body :** `multipart/form-data`, champ `file` (image PNG, JPG ou WebP ; format conseillé 4:3 ; taille max recommandée ex. 5 Mo).
- **Réponse `201 Created` (ou `200 OK`) :**
  ```json
  {
    "imageUrl": "https://cdn.juna.app/dishes/abc123.webp"
  }
  ```
  *(L'adaptateur front `menu.uploadDishImage(file)` extrait `data.imageUrl` pour respecter `Promise<string>`.)*

---

## 5. Tables & Sessions (`TableService`)

### 5.1 `GET /api/v1/restaurants/:slug/tables`
Liste toutes les tables du restaurant, triées par `tableNumber` croissant.

- **Accès :** `staff`, `admin`
- **Réponse `200 OK` (`RestaurantTable[]`) :**
  ```json
  [
    {
      "id": "table-1",
      "restaurantId": "resto-chez-awa",
      "tableNumber": 1,
      "status": "occupied",
      "activeSessionId": "session-1764061200"
    }
  ]
  ```

### 5.2 `GET /api/v1/restaurants/:slug/tables/:tableNumber`
Récupère l'état d'une table spécifique par son numéro (appelé à l'ouverture de la page client `/r/:slug/t/:tableNumber`).

- **Accès :** Public
- **Réponse `200 OK` :** `RestaurantTable`
- **Erreurs :** `404 Not Found` si la table n'existe pas (affiche l'écran « Table introuvable »).

### 5.3 `GET /api/v1/restaurants/:slug/tables/:tableNumber/session`
Récupère la session active de la table (si elle existe).

- **Accès :** Public
- **Réponse `200 OK` :** `TableSession` ou `null` (ou `404` géré en `null` par l'adaptateur front) si `activeSessionId === null`.

### 5.4 `POST /api/v1/restaurants/:slug/tables/:tableNumber/request-bill`
Notifie la caisse / le serveur que les clients de la table demandent l'addition (« Payer en caisse »).

- **Accès :** Public
- **Body :** vide
- **Règles métier :**
  - Table inexistante → `404 Not Found` (`"Table introuvable."`)
  - `table.status === 'paid'` → `409 Conflict` (`"Cette table est déjà payée."`)
  - `table.status === 'free'` → `409 Conflict` (`"Aucune note ouverte sur cette table."`)
  - Passe `table.status` et `activeSession.status` à `'bill_requested'`.
- **Réponse `200 OK` :** `RestaurantTable`
- **Événement temps réel émis :** `table.updated` avec `payload: { "tableNumber": 12, "status": "bill_requested" }`

### 5.5 `POST /api/v1/restaurants/:slug/tables/:tableNumber/release`
Libère manuellement une table une fois les clients partis et la table débarrassée (« Libérer la table »).

- **Accès :** `staff`, `admin`
- **Body :** vide
- **Règles métier :**
  - Table inexistante → `404 Not Found`
  - Uniquement autorisé si `table.status === 'paid'` → sinon `409 Conflict` (`"Seule une table payée peut être libérée."`)
  - Renseigne `session.closedAt = now` sur la session active.
  - Remet `table.status = 'free'` et `table.activeSessionId = null`.
- **Réponse `200 OK` :** `RestaurantTable`
- **Événement temps réel émis :** `table.updated` avec `payload: { "tableNumber": 12, "status": "free" }`

### 5.6 `POST /api/v1/restaurants/:slug/tables`
Ajoute une nouvelle table au restaurant.

- **Accès :** `admin`
- **Body :**
  ```json
  {
    "tableNumber": 13
  }
  ```
- **Validations :**
  - `tableNumber` entier compris entre `1` et `999`.
  - Unicité de `tableNumber` dans le restaurant → `409 Conflict` (`"La table 13 existe déjà."`).
  - Statut initial : `status: 'free'`, `activeSessionId: null`.
- **Réponse `201 Created` :** `RestaurantTable`
- **Événement temps réel émis :** `table.updated`

### 5.7 `PATCH /api/v1/restaurants/:slug/tables/:tableId`
Renumérote une table existante (par son `id` technique).

- **Accès :** `admin`
- **Body :**
  ```json
  {
    "tableNumber": 15
  }
  ```
- **Validations :**
  - `tableNumber` entier entre `1` et `999`.
  - Unicité sur le restaurant hors `tableId` → `409 Conflict` (`"La table 15 existe déjà."`).
  - **Interdit si la table a une session active (`status !== 'free'`)** → `409 Conflict` (`"Impossible de renuméroter une table ayant une session active."`).
- **Réponse `200 OK` :** `RestaurantTable`
- **Événement temps réel émis :** `table.updated` avec `payload: { "tableId": "...", "tableNumber": 15 }`

### 5.8 `DELETE /api/v1/restaurants/:slug/tables/:tableNumber`
Supprime une table du restaurant.

- **Accès :** `admin`
- **Validations :**
  - Table inexistante → `404 Not Found`.
  - **Interdit si `status !== 'free'`** → `409 Conflict` (`"Impossible de supprimer une table ayant une session active."`).
- **Réponse `204 No Content`**
- **Événement temps réel émis :** `table.updated`

---

## 6. Commandes / Tournées (`OrderService`)

### 6.1 `GET /api/v1/restaurants/:slug/orders/active`
Récupère la file active des tournées pour l'écran Cuisine.

- **Accès :** `kitchen`, `staff`, `admin`
- **Règles :**
  - Ne retourne que les tournées dont le statut est dans `['pending', 'preparing', 'ready']` (les commandes `completed` et `cancelled` sont exclues).
  - Tri chronologique croissant par `createdAt ASC` (FIFO).
- **Réponse `200 OK` :** `Order[]`

### 6.2 `GET /api/v1/restaurants/:slug/tables/:tableNumber/orders`
Récupère toutes les tournées de la **session active** d'une table (« Ma note » client et détail table salle).

- **Accès :** Public
- **Règles :**
  - Si la table n'a pas de session active (`activeSessionId === null`, statut `free`), retourne `[]`.
  - Retourne toutes les tournées de `table.activeSessionId` **y compris `completed` et `cancelled`** (le client et la caisse voient les tournées annulées barrées avec leur motif).
  - Tri chronologique croissant par `createdAt ASC`.
- **Réponse `200 OK` :** `Order[]`

### 6.3 `POST /api/v1/restaurants/:slug/tables/:tableNumber/orders`
Envoie une nouvelle tournée en cuisine depuis le panier client.

- **Accès :** Public
- **Body (`CreateOrderInput`) :**
  ```json
  {
    "items": [
      {
        "dishId": "dish-riz-poulet",
        "dishName": "Riz au gras & Poulet braisé",
        "unitPriceFcfa": 3500,
        "quantity": 2
      }
    ],
    "kitchenNote": "Sans piment, sauce à part"
  }
  ```
- **Règles métier & sécurité critiques :**
  1. Table inexistante → `404 Not Found`.
  2. Si `table.status === 'paid'` → `409 Conflict` (`"Cette table est déjà payée. Veuillez attendre que le serveur libère la table."`).
  3. `items` doit contenir au moins 1 ligne et chaque `quantity` doit être un entier `>= 1` → `400 Bad Request` (`"Votre panier est vide."`).
  4. `kitchenNote` optionnelle (`trim()`, max 160 caractères recommandé).
  5. **Vérification serveur du catalogue :** vérifier que chaque `dishId` existe dans le restaurant `:slug` et a `available === true` (si épuisé ou supprimé → `409 Conflict` avec message explicite). **Toujours lire `dishName` et `unitPriceFcfa` depuis la base de données** (ne pas faire confiance au prix envoyé par le client).
  6. **Gestion automatique de session :**
     - Si `table.activeSessionId === null` : créer une `TableSession` (`status: 'occupied'`, `openedAt: now`) et mettre à jour `table.activeSessionId` + `table.status = 'occupied'`.
     - Si la table était en `bill_requested` : la repasser (table et session) à `'occupied'` (le client a ajouté une tournée avant de payer).
  7. Générer un `orderNumber` lisible et séquentiel (ex. `CMD-001`, `CMD-002`, …).
  8. Statut initial de la tournée : `'pending'`.
- **Réponse `201 Created` :** `Order`
- **Événement temps réel émis :** `order.created` avec `payload: { "orderId": "...", "tableNumber": 12 }`

### 6.4 `PATCH /api/v1/restaurants/:slug/orders/:orderId/status`
Fait avancer le statut de préparation ou de service d'une tournée.

- **Accès par transition :**
  - `pending` → `preparing` : `kitchen`, `admin` (« Lancer la préparation »)
  - `preparing` → `ready` : `kitchen`, `admin` (« Commande prête »)
  - `ready` → `completed` : `staff`, `admin` (« Marquer servie »)
- **Body :**
  ```json
  {
    "status": "preparing"
  }
  ```
- **Validations :**
  - Vérifier l'existence de la commande (`404`).
  - Valider la transition via la machine à états (`canTransitionOrderStatus` : refuser toute transition invalide avec `409 Conflict`).
  - Mettre à jour `updatedAt`.
- **Réponse `200 OK` :** `Order`
- **Événement temps réel émis :** `order.updated` avec `payload: { "orderId": "...", "status": "preparing", "tableNumber": 12 }`

### 6.5 `POST /api/v1/restaurants/:slug/orders/:orderId/cancel`
Annule / refuse une tournée non encore payée et la déduit immédiatement de la note.

- **Accès :** `staff`, `admin`
- **Body :**
  ```json
  {
    "reason": "Erreur de saisie"
  }
  ```
  *(Optionnel, max 120 caractères côté UI.)*
- **Validations :**
  - Commande inexistante → `404 Not Found`.
  - Si la session de la commande est clôturée ou `status === 'paid'` → `409 Conflict` (`"Impossible d'annuler une commande sur une table déjà payée."`).
  - Si `order.status` n'est pas dans `['pending', 'preparing', 'ready']` (déjà `completed` ou `cancelled`) → `409 Conflict` (`"Cette commande ne peut plus être annulée."`).
  - Passe `order.status = 'cancelled'`, enregistre `cancellationReason`, met à jour `updatedAt`.
- **Réponse `200 OK` :** `Order`
- **Événement temps réel émis :** `order.updated` avec `payload: { "orderId": "...", "status": "cancelled", "tableNumber": 12 }`

---

## 7. Paiements, FeexPay & Reçus (`PaymentService`)

### 7.1 `POST /api/v1/restaurants/:slug/tables/:tableNumber/payments/feexpay`
Encaisse la totalité de la note ouverte d'une table via **Mobile Money (FeexPay)**.

- **Accès :** Public
- **Body (`FeexPayPaymentInput`) :**
  ```json
  {
    "operator": "mtn_momo",
    "phoneNumber": "+2290197123456",
    "tipFcfa": 500
  }
  ```
- **Validations :**
  - `operator` ∈ `'mtn_momo' | 'moov_money' | 'celtiis_cash'`.
  - `phoneNumber` au format béninois E.164 : `^\+229\d{10}$` (10 chiffres après `+229`).
  - `tipFcfa` entier `>= 0`.
  - Table avec session active non payée (`table.status` ∈ `['occupied', 'bill_requested']`) → sinon `409 Conflict`.
  - Au moins une tournée non annulée sur la session (`subtotalFcfa > 0`) → sinon `409 Conflict` (`"Aucune tournée active à encaisser sur cette table."`).
  - **Calcul serveur obligatoire :** `subtotalFcfa` = somme des `(unitPriceFcfa * quantity)` de toutes les tournées non annulées de la session active ; `totalFcfa = subtotalFcfa + tipFcfa`.
  - Génération d'une référence unique lisible (ex. `JQR-XXXXXX`).
- **Réponse attendue par le contrat actuel (`200 OK` / `201 Created`) :**
  ```json
  {
    "payment": {
      "id": "pay-1764065000",
      "sessionId": "session-1764061200",
      "restaurantId": "resto-chez-awa",
      "tableNumber": 12,
      "reference": "JQR-849201",
      "channel": "feexpay",
      "operator": "mtn_momo",
      "phoneNumber": "+2290197123456",
      "subtotalFcfa": 8000,
      "tipFcfa": 500,
      "totalFcfa": 8500,
      "paidAt": "2026-12-13T14:25:00.000Z"
    },
    "receipt": {
      "reference": "JQR-849201",
      "restaurantName": "Chez Awa",
      "tableNumber": 12,
      "items": [
        {
          "dishId": "dish-riz-poulet",
          "dishName": "Riz au gras & Poulet braisé",
          "unitPriceFcfa": 3500,
          "quantity": 2
        }
      ],
      "subtotalFcfa": 8000,
      "tipFcfa": 500,
      "totalFcfa": 8500,
      "channel": "feexpay",
      "operator": "mtn_momo",
      "paidAt": "2026-12-13T14:25:00.000Z"
    }
  }
  ```
- **Effets de bord :**
  - Passe `table.status = 'paid'`, `session.status = 'paid'`, `session.paymentId = payment.id`.
  - Émet l'événement temps réel : `payment.completed` (`payload: { "tableNumber": 12, "paymentId": "...", "sessionId": "..." }`).
- **Note importante sur le flux asynchrone FeexPay (push USSD + Webhook) :**
  Voir le détail dans la [section 12.2](#122-flux-asynchrone-feexpay).

### 7.2 `POST /api/v1/webhooks/feexpay` *(Serveur-à-serveur)*
Reçoit les confirmations/échecs asynchrones envoyés par FeexPay.

- **Accès :** Serveur FeexPay (vérification de signature/clé secrète obligatoire).
- **Règles :**
  - Traitement **idempotent** (ne pas créer deux `Payment` pour une même transaction/session).
  - Si paiement confirmé : crée `Payment`, passe `table.status = 'paid'` et `session.status = 'paid'`, puis diffuse `payment.completed` sur le canal temps réel.
  - Si paiement refusé / expiré : laisse la table à son état courant (`occupied` ou `bill_requested`) pour permettre au client de réessayer.

### 7.3 `POST /api/v1/restaurants/:slug/tables/:tableNumber/payments/counter`
Valide un encaissement physique en caisse (`Espèces` ou `TPE`).

- **Accès :** `staff`, `admin`
- **Body (`CashPaymentInput`) :**
  ```json
  {
    "method": "cash",
    "tipFcfa": 0
  }
  ```
  - `method` ∈ `'cash' | 'tpe'`
  - `tipFcfa` optionnel (défaut `0`)
- **Règles :** identiques au paiement FeexPay (table `occupied` ou `bill_requested`, au moins 1 tournée non annulée, calcul serveur du sous-total, passe `table.status = 'paid'` et `session.status = 'paid'`).
- **Réponse `201 Created` :** `{ "payment": Payment, "receipt": Receipt }`
- **Événement temps réel émis :** `payment.completed` (`payload: { "tableNumber": 12, "paymentId": "...", "sessionId": "..." }`) — ce qui déclenche automatiquement l'affichage du reçu numérique sur le téléphone du client !

### 7.4 `GET /api/v1/restaurants/:slug/payments/daily`
Récupère la liste des encaissements du jour pour l'écran Admin (`Encaissements du jour`).

- **Accès :** `admin`
- **Règles :**
  - Retourne les paiements dont `paidAt` correspond au jour calendaire courant (fuseau horaire du restaurant, ex. `Africa/Porto-Novo`, UTC+1).
  - Tri décroissant par `paidAt DESC` (les plus récents en premier).
  - *(Optionnel pour évolution future : paramètre query `?date=YYYY-MM-DD`, défaut = aujourd'hui.)*
- **Réponse `200 OK` :** `Payment[]`

### 7.5 `GET /api/v1/restaurants/:slug/sessions/:sessionId/receipt`
Récupère le reçu numérique associé à une session payée (appelé par l'écran client dès qu'il détecte le passage de la table à `paid`).

- **Accès :** Public
- **Réponse `200 OK` :** `Receipt`
- **Erreurs :** `404 Not Found` si aucun paiement n'est associé à `sessionId`.

---

## 8. Gestion du Personnel (`StaffService`)

### 8.1 `GET /api/v1/restaurants/:slug/staff`
Liste tous les comptes du personnel du restaurant (y compris le compte `admin` et les comptes désactivés).

- **Accès :** `admin`
- **Réponse `200 OK` :** `StaffAccount[]` (sans aucun champ mot de passe / hash).

### 8.2 `POST /api/v1/restaurants/:slug/staff`
Crée un nouveau compte membre (`kitchen` ou `staff`).

- **Accès :** `admin`
- **Body (`CreateStaffInput`) :**
  ```json
  {
    "name": "Adjoa Kpovi",
    "email": "adjoa@chezawa.bj",
    "password": "motdepasse123",
    "role": "staff"
  }
  ```
- **Validations :**
  - `name` : min 2 caractères après `trim()`.
  - `email` : format valide, normalisé en minuscules, unique globalement (ou par restaurant) → `409 Conflict` (`"Un compte avec cet email existe déjà."`).
  - `password` : min 6 caractères (hashé côté serveur).
  - `role` : uniquement `'kitchen'` ou `'staff'` (interdire la création d'un `'admin'` via cette route → `400`/`403`).
- **Réponse `201 Created` :** `StaffAccount`
- **Événement temps réel émis :** `staff.updated`

### 8.3 `PATCH /api/v1/restaurants/:slug/staff/:staffId`
Modifie un compte existant.

- **Accès :** `admin`
- **Body (`UpdateStaffInput`) :**
  ```json
  {
    "name": "Adjoa Kpovi",
    "email": "adjoa@chezawa.bj",
    "password": "nouveaumotdepasse",
    "role": "kitchen",
    "active": true
  }
  ```
  *(Tous les champs sont optionnels. Si `password` est omis ou vide, conserver l'ancien mot de passe.)*
- **Validations :**
  - Si `email` fourni : format valide + unicité hors `staffId` → `409 Conflict`.
  - Si `password` fourni et non vide : min 6 caractères.
  - Protéger le compte propriétaire (`role === 'admin'`) : ne jamais permettre de modifier son `role` ni de le désactiver (`active: false`).
- **Réponse `200 OK` :** `StaffAccount` (`404` si introuvable)
- **Événement temps réel émis :** `staff.updated`

### 8.4 `PATCH /api/v1/restaurants/:slug/staff/:staffId/toggle-active`
Active ou désactive un compte personnel en un clic.

- **Accès :** `admin`
- **Body :** vide
- **Règles métier :**
  - Compte introuvable → `404 Not Found`.
  - Si `record.role === 'admin'` → `403 Forbidden` (`"Le compte Gérant principal ne peut pas être désactivé."`).
  - Inverse `active = !active`.
  - Si désactivé (`active = false`), révoquer les tokens/sessions en cours de cet utilisateur.
- **Réponse `200 OK` :** `StaffAccount`
- **Événement temps réel émis :** `staff.updated`

---

## 9. Synchronisation Temps Réel (`RealtimeService`)

Le front-end s'abonne à un flux d'événements pour rafraîchir automatiquement les 4 espaces sans rechargement manuel :
- **Transport recommandé :** WebSocket (`WSS /api/v1/ws?restaurantSlug=:slug`) ou Server-Sent Events (`GET /api/v1/restaurants/:slug/events`).

### Format exact du message (`RealtimeEvent`)

```json
{
  "type": "order.created",
  "restaurantSlug": "chez-awa",
  "timestamp": "2026-12-13T14:30:00.000Z",
  "payload": {
    "orderId": "order-123",
    "tableNumber": 12
  }
}
```

### Catalogue des 6 événements attendus

| Type d'événement | Déclencheurs | `payload` attendu | Écrans abonnés |
| :--- | :--- | :--- | :--- |
| `menu.updated` | CRUD catégorie, CRUD plat, bascule `Disponible` / `Épuisé` | `{ dishId?, available? }` | Client, Admin Menu |
| `table.updated` | `requestBill`, `releaseTable`, création/renumérotation/suppression table | `{ tableNumber?, tableId?, status? }` | Client, Salle, Admin Tables/Print/Encaissements |
| `order.created` | Nouvelle tournée (`createOrder`) | `{ orderId: string, tableNumber: number }` *(obligatoire pour le toast & surlignage Cuisine)* | Client, Cuisine (bip sonore + surlignage), Salle, Admin Encaissements |
| `order.updated` | Changement de statut (`preparing`, `ready`, `completed`) ou annulation (`cancelled`) | `{ orderId: string, status: OrderStatus, tableNumber: number }` | Client, Cuisine, Salle, Admin Encaissements |
| `payment.completed` | Paiement FeexPay ou encaissement Caisse | `{ tableNumber: number, paymentId: string, sessionId: string }` | Client (déclenche affichage du reçu), Salle, Admin Tables/Encaissements |
| `staff.updated` | Création, modification ou activation/désactivation d'un compte | *(optionnel)* | Admin Personnel *(flux staff authentifié uniquement)* |

> **Confidentialité côté client public :** idéalement, les clients publics abonnés sur `/r/:slug/t/:tableNumber` peuvent recevoir un filtre sur leur `tableNumber` pour les événements `table.updated`, `order.*` et `payment.completed`, tout en recevant `menu.updated` pour tout le restaurant. L'événement `staff.updated` ne doit être envoyé qu'aux connexions authentifiées `admin`.

---

## 10. Machines à états & Règles métier critiques

### 10.1 Cycle de vie d'une Tournée (`OrderStatus`)

```
pending (Nouvelle)
  ├──[Cuisine / Admin]──▶ preparing (En préparation)
  │                         ├──[Cuisine / Admin]──▶ ready (Prête)
  │                         │                         ├──[Salle / Admin]──▶ completed (Servie) [FINAL]
  │                         │                         └──[Salle / Admin]──▶ cancelled (Annulée) [FINAL]
  │                         └──[Salle / Admin]──▶ cancelled (Annulée) [FINAL]
  └──[Salle / Admin]──▶ cancelled (Annulée) [FINAL]
```

- L'annulation (`cancelled`) n'est possible que si la session de la table n'est pas `paid` ni clôturée (`closedAt == null`).
- Une tournée `cancelled` est immédiatement exclue du total de la note et retirée de `GET .../orders/active` (Cuisine), mais reste retournée par `GET .../tables/:tableNumber/orders`.

### 10.2 Cycle de vie d'une Table (`TableStatus`)

```
free (Libre)
  └──[Client envoie 1ère tournée]──▶ occupied (En cours)
                                       ├──[Client : Payer en caisse]──▶ bill_requested (Addition demandée)
                                       │                                    ├──[Client : Nouvelle tournée]──▶ occupied
                                       │                                    └──[FeexPay ou Caisse]────────▶ paid (Payée)
                                       └──[FeexPay ou Caisse]────────▶ paid (Payée)
                                                                         └──[Salle / Admin : Libérer la table]──▶ free (Libre)
```

- Dès qu'une table est `paid`, **toute nouvelle commande client est bloquée** jusqu'à l'action manuelle `releaseTable` (`Libérer la table`).

---

## 11. Modèles de données (Schémas JSON / TypeScript)

```ts
export type StaffRole = 'kitchen' | 'staff' | 'admin';
export type TableStatus = 'free' | 'occupied' | 'bill_requested' | 'paid';
export type OrderStatus = 'pending' | 'preparing' | 'ready' | 'completed' | 'cancelled';
export type MobileMoneyOperator = 'mtn_momo' | 'moov_money' | 'celtiis_cash';
export type CashPaymentMethod = 'cash' | 'tpe';
export type PaymentChannel = 'feexpay' | CashPaymentMethod;

export interface Restaurant {
  id: string;
  slug: string;
  name: string;
  currency: 'FCFA';
}

export interface Category {
  id: string;
  restaurantId: string;
  name: string;
  position: number;
}

export interface Dish {
  id: string;
  restaurantId: string;
  categoryId: string;
  name: string;
  description: string;
  priceFcfa: number;
  imageUrl: string;
  available: boolean;
}

export interface RestaurantTable {
  id: string;
  restaurantId: string;
  tableNumber: number;
  status: TableStatus;
  activeSessionId: string | null;
}

export interface TableSession {
  id: string;
  restaurantId: string;
  tableNumber: number;
  status: TableStatus;
  openedAt: string;
  closedAt?: string | null;
  paymentId?: string | null;
}

export interface OrderItem {
  dishId: string;
  dishName: string;
  unitPriceFcfa: number;
  quantity: number;
}

export interface Order {
  id: string;
  sessionId: string;
  restaurantId: string;
  tableNumber: number;
  orderNumber: string;
  items: OrderItem[];
  kitchenNote?: string;
  status: OrderStatus;
  createdAt: string;
  updatedAt: string;
  cancellationReason?: string;
}

export interface Payment {
  id: string;
  sessionId: string;
  restaurantId: string;
  tableNumber: number;
  reference: string;
  channel: PaymentChannel;
  operator?: MobileMoneyOperator;
  phoneNumber?: string;
  subtotalFcfa: number;
  tipFcfa: number;
  totalFcfa: number;
  paidAt: string;
}

export interface Receipt {
  reference: string;
  restaurantName: string;
  tableNumber: number;
  items: OrderItem[];
  subtotalFcfa: number;
  tipFcfa: number;
  totalFcfa: number;
  channel: PaymentChannel;
  operator?: MobileMoneyOperator;
  paidAt: string;
}

export interface StaffAccount {
  id: string;
  restaurantId: string;
  name: string;
  email: string;
  role: StaffRole;
  active: boolean;
  createdAt: string;
}

export interface AuthSession {
  user: StaffAccount;
  token: string;
}
```

---

## 12. Points d'attention pour le branchement Front ↔ Back

### 12.1 Architecture d'adaptateur côté front
Le fichier [`src/services/index.ts`](../src/services/index.ts) contient déjà l'emplacement prévu (`VITE_USE_MOCKS=false`) pour brancher un futur dossier `src/services/api/` implémentant `ServiceRegistry` sans toucher aux composants React.

### 12.2 Flux asynchrone FeexPay
Dans [`src/features/client/FeexPayPayment.tsx`](../src/features/client/FeexPayPayment.tsx), lorsque `useMocks=false` :
- Le front passe à l'étape visuelle `pending` (« En attente de confirmation sur votre téléphone ») et appelle immédiatement `services.payment.payWithFeexPay(...)`, dont il attend `{ payment, receipt }` (ou une `Error` si refusé/expiré).
- **Deux approches possibles à coordonner entre Back et Front :**
  1. **Synchrone / Long-poll côté back-end (sans toucher à l'UI) :** `POST .../payments/feexpay` initie la requête FeexPay et attend le webhook de confirmation (ou poll l'API FeexPay pendant ~60-90 s) avant de renvoyer `{ payment, receipt }` (ou `408`/`402` en cas d'expiration/échec).
  2. **Asynchrone pur (`202 Accepted` + Webhook + WebSocket) :** `POST .../payments/feexpay` renvoie `202` immédiatement ; le webhook FeexPay valide la transaction et émet `payment.completed` (déjà écouté par [`ClientMenuPage.tsx`](../src/features/client/ClientMenuPage.tsx) pour ouvrir le reçu) ou un événement d'échec `payment.failed` (à ajouter côté front avec un léger polling de secours).

### 12.3 Multi-restaurant (`slug`) côté Staff / Admin
Actuellement, les vues authentifiées ([`KitchenPage.tsx`](../src/features/kitchen/KitchenPage.tsx), [`StaffRoomPage.tsx`](../src/features/staff/StaffRoomPage.tsx), [`AdminMenuSection.tsx`](../src/features/admin/AdminMenuSection.tsx), etc.) utilisent `appConfig.defaultRestaurantSlug` (`VITE_DEFAULT_RESTAURANT_SLUG`, défaut `'chez-awa'`) et [`StaffShell.tsx`](../src/components/layout/StaffShell.tsx) affiche « Chez Awa ». Si le back-end gère plusieurs restaurants, il est recommandé d'inclure `restaurantSlug` (ou `restaurant: Restaurant`) dans la réponse de `/auth/login` et `/auth/session` pour le rendre dynamique côté front ultérieurement.

### 12.4 Optimisation éventuelle (hors contrat MVP requis)
Lors du chargement de `/salle` ([`StaffRoomPage.tsx`](../src/features/staff/StaffRoomPage.tsx)) et de `/admin/encaissements` ([`AdminRevenueSection.tsx`](../src/features/admin/AdminRevenueSection.tsx)), le front appelle `getTables` puis `getOrdersForTable` pour chaque table ayant une session active. Ce comportement fonctionne directement avec les routes listées ci-dessus ; si le nombre de tables devient très élevé, un paramètre optionnel `?includeActiveOrders=true` sur `GET /tables` pourra être ajouté plus tard sans casser le contrat de base.

## Complément : reprise sûre des commandes et paiements

- Un envoi de commande porte un `clientRequestId`. Le navigateur le conserve dans son stockage local, par restaurant et table, avant l'appel HTTP. Une reprise ou un rechargement avec le même contenu conserve cet identifiant. Une confirmation permet de terminer cet envoi ; une nouvelle commande reçoit un nouvel identifiant.
- Les connexions WebSocket du personnel suivent le restaurant, indépendamment des tables consultées. L'événement local `connection.resynced` provoque une relecture ; les lectures de commandes de plusieurs tables ne doivent pas elles-mêmes reconnecter le WebSocket.

### `GET /api/v1/qresto/restaurants/:slug/sessions/:sessionId/payment-status`

Accès public, avec les mêmes limites d'accès par table/session que le contrat actuel. Le serveur vérifie que la session appartient au restaurant. Il peut relire une tentative existante auprès de FeexPay, mais ne lance jamais un nouvel encaissement.

La réponse contient `sessionId` et `status` :

- `NONE` : aucune tentative enregistrée, le formulaire peut être proposé.
- `PENDING` : confirmation en attente, aucun nouveau règlement.
- `FAILED` : échec confirmé et absence d'anomalie non résolue, une nouvelle tentative peut être proposée.
- `REVIEW` : anomalie à vérifier, aucun nouveau règlement tant que la situation n'est pas clarifiée.
- `SUCCESS` : réponse contenant aussi `payment` et `receipt`, récupérable même après libération de la table. Le numéro de téléphone et les réponses brutes FeexPay ne sont pas exposés par cette route.

Le navigateur conserve l'identifiant de la session dont il attend le règlement, pour reprendre la vérification après rechargement. Les erreurs `FEEXPAY_ERROR`, les coupures réseau, timeouts et erreurs serveur sont des résultats incertains, pas des preuves d'échec.

L'initiation FeexPay accepte aussi `sessionId` dans son corps. S'il est fourni, il doit correspondre à la session active relue sous verrou ; sinon le serveur répond `409 SESSION_CHANGED` sans appel d'encaissement. Les anciens clients qui omettent ce champ restent compatibles.

Déploiement : mettre à jour le backend avant le frontend qui utilise la nouvelle route. La protection par jetons QR reste un chantier distinct, en attente de décision.
