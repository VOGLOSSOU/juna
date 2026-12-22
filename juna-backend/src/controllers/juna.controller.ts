import { Request, Response, NextFunction } from 'express';
import prisma from '@/config/database';
import junaOfferService from '@/services/juna-offer.service';
import junaPurchaseService from '@/services/juna-purchase.service';
import junaPayoutLotService from '@/services/juna-payout-lot.service';
import { UnauthorizedError, NotFoundError, ForbiddenError } from '@/utils/errors.util';
import type { PurchaseJunaOfferDTO } from '@/validators/juna.validator';

export class JunaController {
  // Catalogue public des offres publiées — aucune authentification requise.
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

  // Le corps est déjà validé/transformé par le middleware validateBody.
  async purchase(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const { clientRequestId, phoneNumber, provider } = req.body as PurchaseJunaOfferDTO;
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

  async getPurchaseById(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const purchase = await junaPurchaseService.getById(req.params.id, req.user.id);
      res.status(200).json({ success: true, data: purchase });
    } catch (err) {
      next(err);
    }
  }

  // Lecture seule, restreinte aux lots du restaurant appelant — jamais de
  // providerId fourni par le client, toujours dérivé de req.user.
  private async requireOwnProvider(userId: string) {
    const provider = await prisma.provider.findUnique({ where: { userId } });
    if (!provider) throw new NotFoundError('Restaurant introuvable', 'PROVIDER_NOT_FOUND');
    return provider;
  }

  async listMyPayoutLots(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const provider = await this.requireOwnProvider(req.user.id);
      const { page, limit } = req.query as unknown as { page: number; limit: number };
      const result = await junaPayoutLotService.listLots({ providerId: provider.id, page, limit });
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async getMyPayoutLotById(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const provider = await this.requireOwnProvider(req.user.id);
      const lot = await junaPayoutLotService.getLotById(req.params.id);
      if (lot.providerId !== provider.id) throw new ForbiddenError('Accès refusé', 'FORBIDDEN');
      res.status(200).json({ success: true, data: lot });
    } catch (err) {
      next(err);
    }
  }
}

export default new JunaController();
