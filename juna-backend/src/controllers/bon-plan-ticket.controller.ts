import { Request, Response, NextFunction } from 'express';
import { TicketStatus } from '@prisma/client';
import bonPlanTicketService from '@/services/bon-plan-ticket.service';
import { UnauthorizedError } from '@/utils/errors.util';
import type { CreateBonPlanTicketDTO } from '@/validators/bon-plan.validator';

export class BonPlanTicketController {
  async create(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const ticket = await bonPlanTicketService.create(req.user.id, req.params.id, req.body as CreateBonPlanTicketDTO);
      res.status(201).json({ success: true, data: ticket });
    } catch (err) {
      next(err);
    }
  }

  async listMine(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const { orderId, status, page, limit } = req.query as unknown as {
        orderId?: string;
        status?: TicketStatus;
        page: number;
        limit: number;
      };
      const result = await bonPlanTicketService.list(req.user.id, req.user.role, { orderId, status, page, limit });
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async getById(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const ticket = await bonPlanTicketService.getById(req.params.id, req.user.id, req.user.role);
      res.status(200).json({ success: true, data: ticket });
    } catch (err) {
      next(err);
    }
  }
}

export default new BonPlanTicketController();
