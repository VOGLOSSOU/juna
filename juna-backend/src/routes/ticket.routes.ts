import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { authenticate, authorize } from '@/middlewares/auth.middleware';
import { validateBody, validateParams, validateQuery } from '@/middlewares/validation.middleware';
import controller from '@/controllers/ticket.controller';
import { createTicketSchema, resolveTicketSchema, ticketIdParams, ticketListQuery } from '@/validators/ticket.validator';

const router = Router();
router.use(authenticate);
router.post('/', validateBody(createTicketSchema), controller.create.bind(controller));
router.get('/me', validateQuery(ticketListQuery), controller.listMine.bind(controller));
router.get('/admin', authorize([UserRole.ADMIN, UserRole.SUPER_ADMIN]), validateQuery(ticketListQuery), controller.listAll.bind(controller));
router.get('/:id', validateParams(ticketIdParams), controller.getById.bind(controller));
router.post('/:id/resolve', authorize([UserRole.ADMIN, UserRole.SUPER_ADMIN]), validateParams(ticketIdParams),
  validateBody(resolveTicketSchema), controller.resolve.bind(controller));
export default router;
