import { Router } from 'express';
import adminService from '@/services/admin.service';
import providerService from '@/services/provider.service';
import payoutService from '@/services/payout.service';
import junaOfferService from '@/services/juna-offer.service';
import junaPayoutLotService from '@/services/juna-payout-lot.service';
import junaOrderService from '@/services/juna-order.service';
import junaPurchaseService from '@/services/juna-purchase.service';
import bonPlanOrderService from '@/services/bon-plan-order.service';
import bonPlanPayoutService from '@/services/bon-plan-payout.service';
import bonPlanRefundService from '@/services/bon-plan-refund.service';
import bonPlanTicketService from '@/services/bon-plan-ticket.service';
import subscriptionController from '@/controllers/subscription.controller';
import { validate, validateQuery, validateParams } from '@/middlewares/validation.middleware';
import { authenticate, requireRole } from '@/middlewares/auth.middleware';
import { UserRole } from '@prisma/client';
import {
  approveProviderSchema,
  rejectProviderSchema,
} from '@/validators/provider.validator';
import {
  adminListPayoutsQuerySchema,
  orderIdParamSchema,
  confirmManualPayoutSchema,
} from '@/validators/payout.validator';
import {
  createJunaOfferSchema,
  updateJunaOfferSchema,
  junaOfferIdParamSchema,
  addJunaOfferItemSchema,
  junaOfferItemParamSchema,
  junaOfferListQuerySchema,
  createJunaPayoutLotSchema,
  junaPayoutLotIdParamSchema,
  junaPayoutLotProviderParamSchema,
  junaPayoutLotListQuerySchema,
  confirmManualJunaPayoutLotSchema,
  junaOrderIdParamSchema,
  junaAdminOrderListQuerySchema,
  junaAdminPurchaseListQuerySchema,
} from '@/validators/juna.validator';
import {
  bonPlanOrderIdParamSchema,
  bonPlanOrderListQuerySchema,
  bonPlanProviderIdParamSchema,
  createBonPlanPayoutLotSchema,
  bonPlanPayoutLotIdParamSchema,
  bonPlanPayoutLotListQuerySchema,
  confirmManualBonPlanPayoutLotSchema,
  bonPlanRefundIdParamSchema,
  bonPlanRefundListQuerySchema,
  openBonPlanRefundSchema,
  confirmBonPlanRefundSchema,
  bonPlanTicketListQuerySchema,
  resolveBonPlanTicketSchema,
} from '@/validators/bon-plan.validator';

const router = Router();

/**
 * GET /api/v1/admin/providers/pending
 * Lister les demandes de fournisseurs en attente
 * Accès: ADMIN uniquement
 */
router.get(
  '/providers/pending',
  authenticate,
  requireRole(UserRole.ADMIN),
  async (req: any, res: any, next: any) => {
    try {
      const result = await providerService.getPending();
      res.json({ success: true, message: 'Fournisseurs en attente', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/admin/providers
 * Lister tous les fournisseurs avec filtres optionnels
 * Accès: ADMIN uniquement
 */
router.get(
  '/providers',
  authenticate,
  requireRole(UserRole.ADMIN),
  async (req: any, res: any, next: any) => {
    try {
      const { status, search } = req.query as any;
      const result = await providerService.listAll({ status, search });
      res.json({ success: true, message: 'Liste des fournisseurs', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/admin/providers/:id
 * Obtenir les détails d'un fournisseur
 * Accès: ADMIN uniquement
 */
router.get(
  '/providers/:id',
  authenticate,
  requireRole(UserRole.ADMIN),
  async (req: any, res: any, next: any) => {
    try {
      const { id } = req.params;
      const result = await providerService.getById(id);
      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * PUT /api/v1/admin/providers/:id/approve
 * Approuver une demande de fournisseur
 * Accès: ADMIN uniquement
 */
router.put(
  '/providers/:id/approve',
  authenticate,
  requireRole(UserRole.ADMIN),
  validate(approveProviderSchema),
  async (req: any, res: any, next: any) => {
    try {
      const adminId = req.user!.id;
      const { id } = req.params;
      const { message } = req.body;
      const result = await providerService.approve(id, adminId, message);
      res.json({ success: true, message: 'Fournisseur approuve avec succes', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * PUT /api/v1/admin/providers/:id/reject
 * Rejeter une demande de fournisseur
 * Accès: ADMIN uniquement
 */
router.put(
  '/providers/:id/reject',
  authenticate,
  requireRole(UserRole.ADMIN),
  validate(rejectProviderSchema),
  async (req: any, res: any, next: any) => {
    try {
      const adminId = req.user!.id;
      const { id } = req.params;
      const { reason } = req.body;
      const result = await providerService.reject(id, adminId, reason);
      res.json({ success: true, message: 'Fournisseur rejete', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * PUT /api/v1/admin/providers/:id/suspend
 * Suspendre un fournisseur
 * Accès: ADMIN uniquement
 */
router.put(
  '/providers/:id/suspend',
  authenticate,
  requireRole(UserRole.ADMIN),
  async (req: any, res: any, next: any) => {
    try {
      const adminId = req.user!.id;
      const { id } = req.params;
      const { reason } = req.body;
      const result = await providerService.suspend(id, adminId, reason);
      res.json({ success: true, message: 'Fournisseur suspendu avec succes', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/admin/users
 * Lister tous les utilisateurs
 * Accès: ADMIN uniquement
 */
router.get(
  '/users',
  authenticate,
  requireRole(UserRole.ADMIN),
  async (req: any, res: any, next: any) => {
    try {
      const { role, isActive, search } = req.query as any;
      const result = await adminService.listUsers({ 
        role, 
        isActive: isActive === 'true' ? true : isActive === 'false' ? false : undefined,
        search 
      });
      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/admin/users/:id
 * Obtenir un utilisateur par ID
 * Accès: ADMIN uniquement
 */
router.get(
  '/users/:id',
  authenticate,
  requireRole(UserRole.ADMIN),
  async (req: any, res: any, next: any) => {
    try {
      const { id } = req.params;
      const result = await adminService.getUserById(id);
      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * PUT /api/v1/admin/users/:id/suspend
 * Suspendre un utilisateur
 * Accès: ADMIN uniquement
 */
router.put(
  '/users/:id/suspend',
  authenticate,
  requireRole(UserRole.ADMIN),
  async (req: any, res: any, next: any) => {
    try {
      const adminId = req.user!.id;
      const { id } = req.params;
      const { reason } = req.body;
      const result = await adminService.suspendUser(id, adminId, reason);
      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * PUT /api/v1/admin/users/:id/activate
 * Réactiver un utilisateur
 * Accès: ADMIN uniquement
 */
router.put(
  '/users/:id/activate',
  authenticate,
  requireRole(UserRole.ADMIN),
  async (req: any, res: any, next: any) => {
    try {
      const { id } = req.params;
      const result = await adminService.activateUser(id, req.user!.id);
      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * PUT /api/v1/admin/users/:id/ban
 * Bannir définitivement un utilisateur (anonymise email + désactive)
 * Accès: ADMIN uniquement
 */
router.put(
  '/users/:id/ban',
  authenticate,
  requireRole(UserRole.ADMIN),
  async (req: any, res: any, next: any) => {
    try {
      const adminId = req.user!.id;
      const { id } = req.params;
      const { reason } = req.body;
      const result = await adminService.banUser(id, adminId, reason);
      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/admin/dashboard
 * Obtenir les statistiques du dashboard
 * Accès: ADMIN uniquement
 */
router.get(
  '/dashboard',
  authenticate,
  requireRole(UserRole.ADMIN),
  async (req: any, res: any, next: any) => {
    try {
      const result = await adminService.getDashboardStats();
      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/admin/dashboard/stats
 * Statistiques détaillées par période
 * Accès: ADMIN uniquement
 */
router.get(
  '/dashboard/stats',
  authenticate,
  requireRole(UserRole.ADMIN),
  async (req: any, res: any, next: any) => {
    try {
      const period = req.query.period as 'day' | 'week' | 'month' | undefined;
      const result = await adminService.getDetailedStats(period);
      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/admin/subscriptions
 * Lister tous les abonnements sans filtre de visibilité (admin)
 * Accès: ADMIN uniquement
 */
router.get(
  '/subscriptions',
  authenticate,
  requireRole(UserRole.ADMIN),
  subscriptionController.getAll.bind(subscriptionController)
);

/**
 * GET /api/v1/admin/payouts
 * Lister les versements (commandes actives/terminées) avec leur statut
 * Accès: ADMIN uniquement
 */
router.get(
  '/payouts',
  authenticate,
  requireRole(UserRole.ADMIN),
  validateQuery(adminListPayoutsQuerySchema),
  async (req: any, res: any, next: any) => {
    try {
      const { page, limit, needsAction } = req.query;
      const result = await payoutService.listForAdmin({ page, limit, needsAction });
      res.json({ success: true, message: 'Versements récupérés avec succès', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * POST /api/v1/admin/payouts/:orderId/confirm-manual
 * Confirmer un versement déjà effectué en dehors du système (cash, ancien PawaPay...)
 * N'envoie aucun argent — prend acte d'un paiement déjà réalisé.
 * Accès: ADMIN uniquement
 */
router.post(
  '/payouts/:orderId/confirm-manual',
  authenticate,
  requireRole(UserRole.ADMIN),
  validateParams(orderIdParamSchema),
  validate(confirmManualPayoutSchema),
  async (req: any, res: any, next: any) => {
    try {
      const { orderId } = req.params;
      const { amount } = req.body;
      const result = await payoutService.adminConfirmManual(orderId, amount);
      res.json({ success: true, message: 'Versement manuel confirmé', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * POST /api/v1/admin/payouts/:orderId/trigger
 * Déclencher réellement le versement via FeexPay (après correction d'un souci)
 * Refusé si une tentative réelle existe déjà pour ce versement.
 * Accès: ADMIN uniquement
 */
router.post(
  '/payouts/:orderId/trigger',
  authenticate,
  requireRole(UserRole.ADMIN),
  validateParams(orderIdParamSchema),
  async (req: any, res: any, next: any) => {
    try {
      const { orderId } = req.params;
      await payoutService.adminTriggerPayout(orderId);
      res.json({ success: true, message: 'Versement déclenché', data: null });
    } catch (error) {
      next(error);
    }
  }
);

// ============================================
// LE JUNA — offres (admin) — voir docs/le-juna.md
// ============================================

/**
 * GET /api/v1/admin/juna-offers
 * Lister les offres Juna (toutes, ou seulement les publiées)
 * Accès: ADMIN uniquement
 */
router.get(
  '/juna-offers',
  authenticate,
  requireRole(UserRole.ADMIN),
  validateQuery(junaOfferListQuerySchema),
  async (req: any, res: any, next: any) => {
    try {
      const includeInactive = req.query.includeInactive === true;
      const result = await junaOfferService.list(includeInactive);
      res.json({ success: true, message: 'Offres Juna récupérées', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * POST /api/v1/admin/juna-offers
 * Créer une offre Juna (prix, nombre de plats, type, durée, bonus promo)
 * Accès: ADMIN uniquement
 */
router.post(
  '/juna-offers',
  authenticate,
  requireRole(UserRole.ADMIN),
  validate(createJunaOfferSchema),
  async (req: any, res: any, next: any) => {
    try {
      const result = await junaOfferService.create(req.body);
      res.status(201).json({ success: true, message: 'Offre Juna créée', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/admin/juna-offers/:id
 * Accès: ADMIN uniquement
 */
router.get(
  '/juna-offers/:id',
  authenticate,
  requireRole(UserRole.ADMIN),
  validateParams(junaOfferIdParamSchema),
  async (req: any, res: any, next: any) => {
    try {
      const result = await junaOfferService.getById(req.params.id);
      res.json({ success: true, message: 'Offre Juna récupérée', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * PATCH /api/v1/admin/juna-offers/:id
 * Accès: ADMIN uniquement
 */
router.patch(
  '/juna-offers/:id',
  authenticate,
  requireRole(UserRole.ADMIN),
  validateParams(junaOfferIdParamSchema),
  validate(updateJunaOfferSchema),
  async (req: any, res: any, next: any) => {
    try {
      const result = await junaOfferService.update(req.params.id, req.body);
      res.json({ success: true, message: 'Offre Juna mise à jour', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * POST /api/v1/admin/juna-offers/:id/items
 * Ajouter un plat éligible (tous restos confondus) à l'offre
 * Accès: ADMIN uniquement
 */
router.post(
  '/juna-offers/:id/items',
  authenticate,
  requireRole(UserRole.ADMIN),
  validateParams(junaOfferIdParamSchema),
  validate(addJunaOfferItemSchema),
  async (req: any, res: any, next: any) => {
    try {
      const result = await junaOfferService.addItem(req.params.id, req.body.mealId);
      res.status(201).json({ success: true, message: 'Plat ajouté à l\'offre', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * DELETE /api/v1/admin/juna-offers/:id/items/:mealId
 * Accès: ADMIN uniquement
 */
router.delete(
  '/juna-offers/:id/items/:mealId',
  authenticate,
  requireRole(UserRole.ADMIN),
  validateParams(junaOfferItemParamSchema),
  async (req: any, res: any, next: any) => {
    try {
      const result = await junaOfferService.removeItem(req.params.id, req.params.mealId);
      res.json({ success: true, message: 'Plat retiré de l\'offre', data: result });
    } catch (error) {
      next(error);
    }
  }
);

// ============================================
// LE JUNA — lots de versement (admin) — voir docs/le-juna.md §3.6/§3.13
// ============================================

/**
 * GET /api/v1/admin/juna-payout-lots/due/:providerId
 * Commandes reçues, non bloquées et pas encore affectées à un lot, pour ce
 * restaurant — avec le total net dû. Aperçu seulement, jamais le total envoyé.
 * Accès: ADMIN uniquement
 */
router.get(
  '/juna-payout-lots/due/:providerId',
  authenticate,
  requireRole(UserRole.ADMIN),
  validateParams(junaPayoutLotProviderParamSchema),
  async (req: any, res: any, next: any) => {
    try {
      const result = await junaPayoutLotService.listDue(req.params.providerId);
      res.json({ success: true, message: 'Commandes dues récupérées', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * POST /api/v1/admin/juna-payout-lots
 * Constitue un lot pour un restaurant à partir des commandes effectivement
 * dues en base, jamais d'une liste/un total fourni par le frontend.
 * Accès: ADMIN uniquement
 */
router.post(
  '/juna-payout-lots',
  authenticate,
  requireRole(UserRole.ADMIN),
  validate(createJunaPayoutLotSchema),
  async (req: any, res: any, next: any) => {
    try {
      const result = await junaPayoutLotService.createLot(req.body.providerId);
      res.status(201).json({ success: true, message: 'Lot Juna créé', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/admin/juna-payout-lots
 * Liste des lots Juna (filtrable par restaurant).
 * Accès: ADMIN uniquement
 */
router.get(
  '/juna-payout-lots',
  authenticate,
  requireRole(UserRole.ADMIN),
  validateQuery(junaPayoutLotListQuerySchema),
  async (req: any, res: any, next: any) => {
    try {
      const { providerId, page, limit } = req.query;
      const result = await junaPayoutLotService.listLots({ providerId, page, limit });
      res.json({ success: true, message: 'Lots Juna récupérés', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/admin/juna-payout-lots/:id
 * Détail d'un lot : commandes couvertes, montants figés, statut.
 * Accès: ADMIN uniquement
 */
router.get(
  '/juna-payout-lots/:id',
  authenticate,
  requireRole(UserRole.ADMIN),
  validateParams(junaPayoutLotIdParamSchema),
  async (req: any, res: any, next: any) => {
    try {
      const result = await junaPayoutLotService.getLotById(req.params.id);
      res.json({ success: true, message: 'Lot Juna récupéré', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * POST /api/v1/admin/juna-payout-lots/:id/trigger
 * Déclenche réellement le virement FeexPay pour ce lot.
 * Accès: ADMIN uniquement
 */
router.post(
  '/juna-payout-lots/:id/trigger',
  authenticate,
  requireRole(UserRole.ADMIN),
  validateParams(junaPayoutLotIdParamSchema),
  async (req: any, res: any, next: any) => {
    try {
      await junaPayoutLotService.triggerLot(req.params.id, req.user.id);
      res.json({ success: true, message: 'Versement du lot déclenché', data: null });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * POST /api/v1/admin/juna-payout-lots/:id/confirm-manual
 * Enregistre un règlement déjà effectué hors plateforme — n'envoie aucun argent.
 * Accès: ADMIN uniquement
 */
router.post(
  '/juna-payout-lots/:id/confirm-manual',
  authenticate,
  requireRole(UserRole.ADMIN),
  validateParams(junaPayoutLotIdParamSchema),
  validate(confirmManualJunaPayoutLotSchema),
  async (req: any, res: any, next: any) => {
    try {
      const result = await junaPayoutLotService.confirmManualLot(req.params.id, req.user.id, req.body);
      res.json({ success: true, message: 'Règlement manuel du lot confirmé', data: result });
    } catch (error) {
      next(error);
    }
  }
);

// ============================================
// LE JUNA — vue support/admin (lecture seule)
// ============================================

/**
 * GET /api/v1/admin/juna-purchases
 * Lister tous les pass Juna (filtrable par client ou recherche nom/email).
 * Accès: ADMIN uniquement
 */
router.get(
  '/juna-purchases',
  authenticate,
  requireRole(UserRole.ADMIN),
  validateQuery(junaAdminPurchaseListQuerySchema),
  async (req: any, res: any, next: any) => {
    try {
      const { userId, search, page, limit } = req.query;
      const result = await junaPurchaseService.listForAdmin({ userId, search, page, limit });
      res.json({ success: true, message: 'Pass Juna récupérés', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/admin/juna-orders
 * Lister toutes les commandes Juna (filtrable par statut, restaurant, numéro).
 * Accès: ADMIN uniquement
 */
router.get(
  '/juna-orders',
  authenticate,
  requireRole(UserRole.ADMIN),
  validateQuery(junaAdminOrderListQuerySchema),
  async (req: any, res: any, next: any) => {
    try {
      const { status, providerId, search, page, limit } = req.query;
      const result = await junaOrderService.listForAdmin({ status, providerId, search, page, limit });
      res.json({ success: true, message: 'Commandes Juna récupérées', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/admin/juna-orders/:id
 * Détail d'une commande Juna.
 * Accès: ADMIN uniquement
 */
router.get(
  '/juna-orders/:id',
  authenticate,
  requireRole(UserRole.ADMIN),
  validateParams(junaOrderIdParamSchema),
  async (req: any, res: any, next: any) => {
    try {
      const result = await junaOrderService.getById(req.params.id, req.user.id, req.user.role);
      res.json({ success: true, message: 'Commande Juna récupérée', data: result });
    } catch (error) {
      next(error);
    }
  }
);

// ============================================
// LES BONS PLANS — commandes, remboursements, réclamations, lots de
// versement (admin) — voir docs/les-bons-plans.md
// ============================================

/**
 * GET /api/v1/admin/bon-plan-orders
 * Accès: ADMIN uniquement
 */
router.get(
  '/bon-plan-orders',
  authenticate,
  requireRole(UserRole.ADMIN),
  validateQuery(bonPlanOrderListQuerySchema),
  async (req: any, res: any, next: any) => {
    try {
      const { status, providerId, search, page, limit } = req.query;
      const result = await bonPlanOrderService.listForAdmin({ status, providerId, search, page, limit });
      res.json({ success: true, message: 'Commandes Bons plans récupérées', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/admin/bon-plan-orders/:id
 * Accès: ADMIN uniquement
 */
router.get(
  '/bon-plan-orders/:id',
  authenticate,
  requireRole(UserRole.ADMIN),
  validateParams(bonPlanOrderIdParamSchema),
  async (req: any, res: any, next: any) => {
    try {
      const result = await bonPlanOrderService.getById(req.params.id, req.user.id, req.user.role);
      res.json({ success: true, message: 'Commande Bon plan récupérée', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * POST /api/v1/admin/bon-plan-orders/:id/refund
 * Ouvre un dossier de remboursement manuel pour une commande déjà payée, en
 * dehors du refus automatique (§8/§9).
 * Accès: ADMIN uniquement
 */
router.post(
  '/bon-plan-orders/:id/refund',
  authenticate,
  requireRole(UserRole.ADMIN),
  validateParams(bonPlanOrderIdParamSchema),
  validate(openBonPlanRefundSchema),
  async (req: any, res: any, next: any) => {
    try {
      const result = await bonPlanRefundService.open(req.params.id, req.body);
      res.status(201).json({ success: true, message: 'Dossier de remboursement ouvert', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/admin/bon-plan-refunds
 * Accès: ADMIN uniquement
 */
router.get(
  '/bon-plan-refunds',
  authenticate,
  requireRole(UserRole.ADMIN),
  validateQuery(bonPlanRefundListQuerySchema),
  async (req: any, res: any, next: any) => {
    try {
      const { status, page, limit } = req.query;
      const result = await bonPlanRefundService.listForAdmin({ status, page, limit });
      res.json({ success: true, message: 'Dossiers de remboursement récupérés', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/admin/bon-plan-refunds/:id
 * Accès: ADMIN uniquement
 */
router.get(
  '/bon-plan-refunds/:id',
  authenticate,
  requireRole(UserRole.ADMIN),
  validateParams(bonPlanRefundIdParamSchema),
  async (req: any, res: any, next: any) => {
    try {
      const result = await bonPlanRefundService.getById(req.params.id);
      res.json({ success: true, message: 'Dossier de remboursement récupéré', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * POST /api/v1/admin/bon-plan-refunds/:id/confirm
 * Remboursement manuel audité — référence, montant et admin exigés (§9).
 * Accès: ADMIN uniquement
 */
router.post(
  '/bon-plan-refunds/:id/confirm',
  authenticate,
  requireRole(UserRole.ADMIN),
  validateParams(bonPlanRefundIdParamSchema),
  validate(confirmBonPlanRefundSchema),
  async (req: any, res: any, next: any) => {
    try {
      const result = await bonPlanRefundService.confirm(req.params.id, req.user.id, req.body);
      res.json({ success: true, message: 'Remboursement confirmé', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/admin/bon-plan-payout-lots/due/:providerId
 * Commandes reçues, non bloquées et pas encore affectées à un lot, pour ce
 * restaurant — avec le total net dû. Aperçu seulement.
 * Accès: ADMIN uniquement
 */
router.get(
  '/bon-plan-payout-lots/due/:providerId',
  authenticate,
  requireRole(UserRole.ADMIN),
  validateParams(bonPlanProviderIdParamSchema),
  async (req: any, res: any, next: any) => {
    try {
      const result = await bonPlanPayoutService.listDue(req.params.providerId);
      res.json({ success: true, message: 'Commandes dues récupérées', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * POST /api/v1/admin/bon-plan-payout-lots
 * Constitue un lot pour un restaurant à partir des commandes effectivement
 * dues en base, jamais d'une liste/un total fourni par le frontend.
 * Accès: ADMIN uniquement
 */
router.post(
  '/bon-plan-payout-lots',
  authenticate,
  requireRole(UserRole.ADMIN),
  validate(createBonPlanPayoutLotSchema),
  async (req: any, res: any, next: any) => {
    try {
      const result = await bonPlanPayoutService.createLot(req.body.providerId);
      res.status(201).json({ success: true, message: 'Lot Bon plan créé', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/admin/bon-plan-payout-lots
 * Accès: ADMIN uniquement
 */
router.get(
  '/bon-plan-payout-lots',
  authenticate,
  requireRole(UserRole.ADMIN),
  validateQuery(bonPlanPayoutLotListQuerySchema),
  async (req: any, res: any, next: any) => {
    try {
      const { providerId, page, limit } = req.query;
      const result = await bonPlanPayoutService.listLots({ providerId, page, limit });
      res.json({ success: true, message: 'Lots Bons plans récupérés', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/admin/bon-plan-payout-lots/:id
 * Accès: ADMIN uniquement
 */
router.get(
  '/bon-plan-payout-lots/:id',
  authenticate,
  requireRole(UserRole.ADMIN),
  validateParams(bonPlanPayoutLotIdParamSchema),
  async (req: any, res: any, next: any) => {
    try {
      const result = await bonPlanPayoutService.getLotById(req.params.id);
      res.json({ success: true, message: 'Lot Bon plan récupéré', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * POST /api/v1/admin/bon-plan-payout-lots/:id/trigger
 * Accès: ADMIN uniquement
 */
router.post(
  '/bon-plan-payout-lots/:id/trigger',
  authenticate,
  requireRole(UserRole.ADMIN),
  validateParams(bonPlanPayoutLotIdParamSchema),
  async (req: any, res: any, next: any) => {
    try {
      await bonPlanPayoutService.triggerLot(req.params.id, req.user.id);
      res.json({ success: true, message: 'Versement déclenché' });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * POST /api/v1/admin/bon-plan-payout-lots/:id/confirm-manual
 * Accès: ADMIN uniquement
 */
router.post(
  '/bon-plan-payout-lots/:id/confirm-manual',
  authenticate,
  requireRole(UserRole.ADMIN),
  validateParams(bonPlanPayoutLotIdParamSchema),
  validate(confirmManualBonPlanPayoutLotSchema),
  async (req: any, res: any, next: any) => {
    try {
      const result = await bonPlanPayoutService.confirmManualLot(req.params.id, req.user.id, req.body);
      res.json({ success: true, message: 'Versement manuel confirmé', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/admin/bon-plan-tickets
 * Accès: ADMIN uniquement
 */
router.get(
  '/bon-plan-tickets',
  authenticate,
  requireRole(UserRole.ADMIN),
  validateQuery(bonPlanTicketListQuerySchema),
  async (req: any, res: any, next: any) => {
    try {
      const result = await bonPlanTicketService.list(req.user.id, req.user.role, req.query, true);
      res.json({ success: true, message: 'Réclamations Bons plans récupérées', data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * POST /api/v1/admin/bon-plan-tickets/:id/resolve
 * Accès: ADMIN uniquement
 */
router.post(
  '/bon-plan-tickets/:id/resolve',
  authenticate,
  requireRole(UserRole.ADMIN),
  validate(resolveBonPlanTicketSchema),
  async (req: any, res: any, next: any) => {
    try {
      const result = await bonPlanTicketService.resolve(req.params.id, req.user.id, req.user.role, req.body);
      res.json({ success: true, message: 'Réclamation mise à jour', data: result });
    } catch (error) {
      next(error);
    }
  }
);

export default router;
