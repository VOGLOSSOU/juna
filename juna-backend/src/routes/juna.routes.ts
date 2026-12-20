import { Router } from 'express';
import junaController from '@/controllers/juna.controller';
import { authenticate } from '@/middlewares/auth.middleware';
import { validateParams } from '@/middlewares/validation.middleware';
import { junaOfferIdParamSchema, junaCheckoutIdParamSchema } from '@/validators/juna.validator';

const router = Router();

router.get('/offers', authenticate, junaController.listOffers.bind(junaController));

router.get(
  '/offers/:id',
  authenticate,
  validateParams(junaOfferIdParamSchema),
  junaController.getOffer.bind(junaController)
);

router.post(
  '/offers/:id/purchase',
  authenticate,
  validateParams(junaOfferIdParamSchema),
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
