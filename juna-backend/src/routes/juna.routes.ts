import { Router } from 'express';
import junaController from '@/controllers/juna.controller';
import junaOrderController from '@/controllers/juna-order.controller';
import { authenticate } from '@/middlewares/auth.middleware';
import { validateBody, validateParams, validateQuery } from '@/middlewares/validation.middleware';
import {
  junaOfferIdParamSchema,
  junaCheckoutIdParamSchema,
  junaPurchaseIdParamSchema,
  junaOrderIdParamSchema,
  junaPayoutLotIdParamSchema,
  junaPayoutLotMyQuerySchema,
  purchaseJunaOfferSchema,
  createJunaOrderSchema,
  refuseJunaOrderSchema,
} from '@/validators/juna.validator';

const router = Router();

// Catalogue public : visible sans connexion, comme prévu au plan — seul
// l'achat (ci-dessous) exige une authentification.
router.get('/offers', junaController.listOffers.bind(junaController));

router.get(
  '/offers/:id',
  validateParams(junaOfferIdParamSchema),
  junaController.getOffer.bind(junaController)
);

router.post(
  '/offers/:id/purchase',
  authenticate,
  validateParams(junaOfferIdParamSchema),
  validateBody(purchaseJunaOfferSchema),
  junaController.purchase.bind(junaController)
);

router.get(
  '/checkouts/:checkoutId/status',
  authenticate,
  validateParams(junaCheckoutIdParamSchema),
  junaController.getPurchaseStatus.bind(junaController)
);

router.get('/purchases/me', authenticate, junaController.listMyPurchases.bind(junaController));

router.get(
  '/purchases/:id',
  authenticate,
  validateParams(junaPurchaseIdParamSchema),
  junaController.getPurchaseById.bind(junaController)
);

// Commandes Juna. L'annulation libre avant acceptation réutilise la route
// existante DELETE /orders/:id (orderService.cancel), inchangée.
router.post(
  '/orders',
  authenticate,
  validateBody(createJunaOrderSchema),
  junaOrderController.create.bind(junaOrderController)
);

router.get('/orders/me', authenticate, junaOrderController.listMine.bind(junaOrderController));

router.get('/orders/provider/me', authenticate, junaOrderController.listForProvider.bind(junaOrderController));

router.get(
  '/orders/:id',
  authenticate,
  validateParams(junaOrderIdParamSchema),
  junaOrderController.getById.bind(junaOrderController)
);

router.put(
  '/orders/:id/accept',
  authenticate,
  validateParams(junaOrderIdParamSchema),
  junaOrderController.accept.bind(junaOrderController)
);

router.put(
  '/orders/:id/refuse',
  authenticate,
  validateParams(junaOrderIdParamSchema),
  validateBody(refuseJunaOrderSchema),
  junaOrderController.refuse.bind(junaOrderController)
);

router.post(
  '/orders/:id/confirm-received',
  authenticate,
  validateParams(junaOrderIdParamSchema),
  junaOrderController.confirmReceived.bind(junaOrderController)
);

// Lots de versement Juna, vue prestataire — lecture seule, jamais de
// providerId en paramètre : toujours restreint au restaurant appelant.
router.get(
  '/payout-lots/me',
  authenticate,
  validateQuery(junaPayoutLotMyQuerySchema),
  junaController.listMyPayoutLots.bind(junaController)
);

router.get(
  '/payout-lots/me/:id',
  authenticate,
  validateParams(junaPayoutLotIdParamSchema),
  junaController.getMyPayoutLotById.bind(junaController)
);

export default router;
