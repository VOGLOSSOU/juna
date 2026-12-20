import { Request, Response, NextFunction } from 'express';
import junaOfferService from '@/services/juna-offer.service';
import junaPurchaseService from '@/services/juna-purchase.service';
import { UnauthorizedError, NotFoundError } from '@/utils/errors.util';
import { purchaseJunaOfferSchema } from '@/validators/juna.validator';

export class JunaController {
  // Offres publiées, visibles par tout client authentifié.
  async listOffers(req: Request, res: Response, next: NextFunction) {
    try {
      const offers = await junaOfferService.list(false);
      res.status(200).json({ success: true, data: offers });
    } catch (err) {
      next(err);
    }
  }

  async getOffer(req: Request, res: Response, next: NextFunction) {
    try {
      const offer = await junaOfferService.getById(req.params.id);
      // Un brouillon n'est jamais visible d'un client, même avec son ID exact.
      if (!offer.isActive) throw new NotFoundError('Offre Juna introuvable', 'JUNA_OFFER_NOT_FOUND');
      res.status(200).json({ success: true, data: offer });
    } catch (err) {
      next(err);
    }
  }

  async purchase(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const { clientRequestId, phoneNumber, provider } = purchaseJunaOfferSchema.parse(req.body);
      const result = await junaPurchaseService.purchase(req.user.id, req.params.id, {
        clientRequestId,
        phoneNumber,
        provider,
      });
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async getPurchaseStatus(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const result = await junaPurchaseService.getStatus(req.params.checkoutId, req.user.id);
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async listMyPurchases(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const purchases = await junaPurchaseService.listForUser(req.user.id);
      res.status(200).json({ success: true, data: purchases });
    } catch (err) {
      next(err);
    }
  }
}

export default new JunaController();
