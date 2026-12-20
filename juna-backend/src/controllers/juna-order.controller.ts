import { Request, Response, NextFunction } from 'express';
import junaOrderService from '@/services/juna-order.service';
import { UnauthorizedError } from '@/utils/errors.util';
import type { CreateJunaOrderDTO, RefuseJunaOrderDTO } from '@/validators/juna.validator';

export class JunaOrderController {
  async create(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const order = await junaOrderService.create(req.user.id, req.body as CreateJunaOrderDTO);
      res.status(201).json({ success: true, data: order });
    } catch (err) {
      next(err);
    }
  }

  async listMine(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const orders = await junaOrderService.listForUser(req.user.id);
      res.status(200).json({ success: true, data: orders });
    } catch (err) {
      next(err);
    }
  }

  async listForProvider(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const orders = await junaOrderService.listForProvider(req.user.id);
      res.status(200).json({ success: true, data: orders });
    } catch (err) {
      next(err);
    }
  }

  async getById(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const order = await junaOrderService.getById(req.params.id, req.user.id, req.user.role);
      res.status(200).json({ success: true, data: order });
    } catch (err) {
      next(err);
    }
  }

  async accept(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const order = await junaOrderService.accept(req.params.id, req.user.id);
      res.status(200).json({ success: true, data: order });
    } catch (err) {
      next(err);
    }
  }

  async refuse(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const { reason } = req.body as RefuseJunaOrderDTO;
      const order = await junaOrderService.refuse(req.params.id, req.user.id, reason);
      res.status(200).json({ success: true, data: order });
    } catch (err) {
      next(err);
    }
  }

  async confirmReceived(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const order = await junaOrderService.confirmReceived(req.params.id, req.user.id);
      res.status(200).json({ success: true, data: order });
    } catch (err) {
      next(err);
    }
  }
}

export default new JunaOrderController();
