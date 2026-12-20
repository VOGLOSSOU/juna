import { Request, Response, NextFunction } from 'express';
import ticketService from '@/services/ticket.service';
import { UnauthorizedError } from '@/utils/errors.util';
import type { TicketListDTO } from '@/validators/ticket.validator';

export class TicketController {
  async create(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const ticket = await ticketService.create(req.user.id, req.body);
      res.status(201).json({ success: true, data: ticket });
    } catch (error) { next(error); }
  }
  async listMine(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const result = await ticketService.list(req.user.id, req.user.role, req.query as unknown as TicketListDTO);
      res.json({ success: true, data: result });
    } catch (error) { next(error); }
  }
  async listAll(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const result = await ticketService.list(req.user.id, req.user.role, req.query as unknown as TicketListDTO, true);
      res.json({ success: true, data: result });
    } catch (error) { next(error); }
  }
  async getById(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      res.json({ success: true, data: await ticketService.getById(req.params.id, req.user.id, req.user.role) });
    } catch (error) { next(error); }
  }
  async resolve(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      res.json({ success: true, data: await ticketService.resolve(req.params.id, req.user.id, req.user.role, req.body) });
    } catch (error) { next(error); }
  }
}
export default new TicketController();
