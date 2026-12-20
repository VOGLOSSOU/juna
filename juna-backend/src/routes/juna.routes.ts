import { Router } from 'express';
import junaController from '@/controllers/juna.controller';
import { authenticate } from '@/middlewares/auth.middleware';
import { validateBody, validateParams } from '@/middlewares/validation.middleware';
import {
  junaOfferIdParamSchema,
  junaCheckoutIdParamSchema,
  purchaseJunaOfferSchema,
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

export default router;
