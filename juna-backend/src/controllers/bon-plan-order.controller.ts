import { Request, Response, NextFunction } from 'express';
import bonPlanOrderService from '@/services/bon-plan-order.service';
import { UnauthorizedError } from '@/utils/errors.util';
import type { RefuseBonPlanOrderDTO } from '@/validators/bon-plan.validator';

export class BonPlanOrderController {
  async listMine(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const orders = await bonPlanOrderService.listForUser(req.user.id);
      res.status(200).json({ success: true, data: orders });
    } catch (err) {
      next(err);
    }
  }

  async listForProvider(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const orders = await bonPlanOrderService.listForProvider(req.user.id);
      res.status(200).json({ success: true, data: orders });
    } catch (err) {
      next(err);
    }
  }

  async getById(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const order = await bonPlanOrderService.getById(req.params.id, req.user.id, req.user.role);
      res.status(200).json({ success: true, data: order });
    } catch (err) {
      next(err);
    }
  }

  async accept(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const order = await bonPlanOrderService.accept(req.params.id, req.user.id);
      res.status(200).json({ success: true, data: order });
    } catch (err) {
      next(err);
    }
  }

  async refuse(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const { reason } = req.body as RefuseBonPlanOrderDTO;
      const order = await bonPlanOrderService.refuse(req.params.id, req.user.id, reason);
      res.status(200).json({ success: true, data: order });
    } catch (err) {
      next(err);
    }
  }

  async confirmReceived(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const order = await bonPlanOrderService.confirmReceived(req.params.id, req.user.id);
      res.status(200).json({ success: true, data: order });
    } catch (err) {
      next(err);
    }
  }
}

export default new BonPlanOrderController();
