import { Request, Response, NextFunction } from 'express';
import prisma from '@/config/database';
import bonPlanCatalogueService from '@/services/bon-plan-catalogue.service';
import bonPlanPurchaseService from '@/services/bon-plan-purchase.service';
import bonPlanPayoutService from '@/services/bon-plan-payout.service';
import { resolveBonPlanComposition, resolveBonPlanPreview } from '@/utils/bon-plan-pricing.util';
import { UnauthorizedError, NotFoundError, ForbiddenError } from '@/utils/errors.util';
import type { BonPlanPreviewDTO, BonPlanCompositionDTO, CreateBonPlanCheckoutDTO } from '@/validators/bon-plan.validator';

export class BonPlanController {
  // Catalogue public : visible sans connexion — seul le devis/l'achat exige
  // une authentification.
  async listFeatured(req: Request, res: Response, next: NextFunction) {
    try {
      const { cityId, page, limit } = req.query as unknown as { cityId?: string; page: number; limit: number };
      const result = await bonPlanCatalogueService.listFeatured({ cityId, page, limit });
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async getMeal(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await bonPlanCatalogueService.getMealDetail(req.params.mealId);
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async preview(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await resolveBonPlanPreview(req.body as BonPlanPreviewDTO);
      res.status(200).json({ success: true, data: result });
    } catch (err) { next(err); }
  }

  // Revalide et retarife entièrement depuis la base (§6) — jamais un calcul
  // fait côté client, jamais persisté : seule la réservation du checkout l'est.
  async quote(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const resolved = await resolveBonPlanComposition(req.body as BonPlanCompositionDTO);
      res.status(200).json({ success: true, data: resolved });
    } catch (err) {
      next(err);
    }
  }

  async checkout(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const result = await bonPlanPurchaseService.purchase(req.user.id, req.body as CreateBonPlanCheckoutDTO);
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async getCheckoutStatus(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const result = await bonPlanPurchaseService.getStatus(req.params.checkoutId, req.user.id);
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  // Lecture seule, restreinte aux lots du restaurant appelant.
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
      const result = await bonPlanPayoutService.listLots({ providerId: provider.id, page, limit });
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async getMyPayoutLotById(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const provider = await this.requireOwnProvider(req.user.id);
      const lot = await bonPlanPayoutService.getLotById(req.params.id);
      if (lot.providerId !== provider.id) throw new ForbiddenError('Accès refusé', 'FORBIDDEN');
      res.status(200).json({ success: true, data: lot });
    } catch (err) {
      next(err);
    }
  }
}

export default new BonPlanController();
