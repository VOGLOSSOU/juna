import { Router } from 'express';
import bonPlanController from '@/controllers/bon-plan.controller';
import bonPlanOrderController from '@/controllers/bon-plan-order.controller';
import bonPlanTicketController from '@/controllers/bon-plan-ticket.controller';
import { authenticate } from '@/middlewares/auth.middleware';
import { validateBody, validateParams, validateQuery } from '@/middlewares/validation.middleware';
import {
  bonPlanCatalogueQuerySchema,
  bonPlanMealIdParamSchema,
  quoteBonPlanSchema,
  previewBonPlanSchema,
  createBonPlanCheckoutSchema,
  bonPlanCheckoutIdParamSchema,
  bonPlanOrderIdParamSchema,
  refuseBonPlanOrderSchema,
  bonPlanPayoutLotIdParamSchema,
  bonPlanPayoutLotMyQuerySchema,
  createBonPlanTicketSchema,
  bonPlanTicketListQuerySchema,
} from '@/validators/bon-plan.validator';

const router = Router();

// Routes nommées/multi-segments d'abord : jamais absorbées par le paramètre
// ":mealId" du catalogue (même précaution que pour les routes mobiles —
// toujours les statiques avant les dynamiques).

// Item total before choosing reception. No payment or personal data accepted.
router.post('/preview', validateBody(previewBonPlanSchema), bonPlanController.preview.bind(bonPlanController));

router.post(
  '/quotes',
  authenticate,
  validateBody(quoteBonPlanSchema),
  bonPlanController.quote.bind(bonPlanController)
);

router.post(
  '/checkouts',
  authenticate,
  validateBody(createBonPlanCheckoutSchema),
  bonPlanController.checkout.bind(bonPlanController)
);

router.get(
  '/checkouts/:checkoutId/status',
  authenticate,
  validateParams(bonPlanCheckoutIdParamSchema),
  bonPlanController.getCheckoutStatus.bind(bonPlanController)
);

router.get('/orders/me', authenticate, bonPlanOrderController.listMine.bind(bonPlanOrderController));

router.get(
  '/orders/provider/me',
  authenticate,
  bonPlanOrderController.listForProvider.bind(bonPlanOrderController)
);

router.get(
  '/orders/:id',
  authenticate,
  validateParams(bonPlanOrderIdParamSchema),
  bonPlanOrderController.getById.bind(bonPlanOrderController)
);

router.post(
  '/orders/:id/accept',
  authenticate,
  validateParams(bonPlanOrderIdParamSchema),
  bonPlanOrderController.accept.bind(bonPlanOrderController)
);

router.post(
  '/orders/:id/refuse',
  authenticate,
  validateParams(bonPlanOrderIdParamSchema),
  validateBody(refuseBonPlanOrderSchema),
  bonPlanOrderController.refuse.bind(bonPlanOrderController)
);

router.post(
  '/orders/:id/confirm-received',
  authenticate,
  validateParams(bonPlanOrderIdParamSchema),
  bonPlanOrderController.confirmReceived.bind(bonPlanOrderController)
);

// Réclamations — rattachées explicitement à une commande Bons plans, jamais
// à orderId (voir docs/les-bons-plans.md §8).
router.post(
  '/orders/:id/tickets',
  authenticate,
  validateParams(bonPlanOrderIdParamSchema),
  validateBody(createBonPlanTicketSchema),
  bonPlanTicketController.create.bind(bonPlanTicketController)
);

router.get(
  '/tickets/me',
  authenticate,
  validateQuery(bonPlanTicketListQuerySchema),
  bonPlanTicketController.listMine.bind(bonPlanTicketController)
);

router.get('/tickets/:id', authenticate, bonPlanTicketController.getById.bind(bonPlanTicketController));

// Lots de versement, vue prestataire — lecture seule, jamais de providerId en
// paramètre : toujours restreint au restaurant appelant.
router.get(
  '/payout-lots/me',
  authenticate,
  validateQuery(bonPlanPayoutLotMyQuerySchema),
  bonPlanController.listMyPayoutLots.bind(bonPlanController)
);

router.get(
  '/payout-lots/me/:id',
  authenticate,
  validateParams(bonPlanPayoutLotIdParamSchema),
  bonPlanController.getMyPayoutLotById.bind(bonPlanController)
);

// Catalogue public : visible sans connexion.
router.get(
  '/',
  validateQuery(bonPlanCatalogueQuerySchema),
  bonPlanController.listFeatured.bind(bonPlanController)
);

router.get(
  '/:mealId',
  validateParams(bonPlanMealIdParamSchema),
  bonPlanController.getMeal.bind(bonPlanController)
);

export default router;
