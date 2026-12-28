import { Prisma, TicketStatus } from '@prisma/client';
import prisma from '@/config/database';
import { ConflictError, ForbiddenError, NotFoundError } from '@/utils/errors.util';
import { lockBonPlanOrder } from './bon-plan-order.service';
import type { CreateBonPlanTicketDTO, ResolveBonPlanTicketDTO } from '@/validators/bon-plan.validator';

const admin = (role: string) => role === 'ADMIN' || role === 'SUPER_ADMIN';
const ACTIVE_STATUSES = ['OPEN', 'IN_PROGRESS', 'ESCALATED'] as const;
const CLOSING_STATUSES = ['RESOLVED', 'CLOSED'] as const;
const orderSummary = { select: { id: true, orderNumber: true, status: true } } as const;

// Réclamations Bons plans, dans la même table SupportTicket que Le Juna mais
// rattachées via bonPlanOrderId (jamais orderId — voir docs/les-bons-plans.md
// §8). Service séparé, délibérément plus simple que ticket.service.ts : aucune
// action métier embarquée dans la résolution, un remboursement se déclenche
// toujours via un endpoint dédié, revérifié sous verrou.
export class BonPlanTicketService {
  async create(userId: string, orderId: string, data: CreateBonPlanTicketDTO) {
    return prisma.$transaction(async (tx) => {
      const order = await lockBonPlanOrder(tx, orderId);
      if (order.userId !== userId) throw new ForbiddenError('Accès refusé', 'FORBIDDEN');
      if (order.status === 'REFUND_PENDING' || order.status === 'REFUNDED') {
        throw new ConflictError('Cette commande fait déjà l\'objet d\'un remboursement.', 'BON_PLAN_ORDER_ALREADY_REFUNDING');
      }
      const ticket = await tx.supportTicket.create({
        data: {
          userId,
          bonPlanOrderId: orderId,
          category: data.category,
          subject: data.subject,
          description: data.description,
        },
      });
      // Exclut la commande de tout lot de règlement tant que la réclamation
      // n'est pas levée — jamais écrasé si déjà posé par une autre réclamation.
      await tx.bonPlanOrder.update({
        where: { id: orderId },
        data: { payoutBlockedAt: order.payoutBlockedAt ?? new Date() },
      });
      return ticket;
    });
  }

  async list(
    userId: string,
    role: string,
    query: { orderId?: string; status?: TicketStatus; page: number; limit: number },
    all = false
  ) {
    if (all && !admin(role)) throw new ForbiddenError('Accès refusé', 'FORBIDDEN');
    const where: Prisma.SupportTicketWhereInput = {
      bonPlanOrderId: { not: null },
      ...(all ? {} : { userId }),
      ...(query.status ? { status: query.status } : {}),
      ...(query.orderId ? { bonPlanOrderId: query.orderId } : {}),
    };
    const [items, total] = await prisma.$transaction([
      prisma.supportTicket.findMany({
        where,
        include: { bonPlanOrder: orderSummary },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: query.limit,
        skip: (query.page - 1) * query.limit,
      }),
      prisma.supportTicket.count({ where }),
    ]);
    return { items, total, page: query.page, limit: query.limit };
  }

  async getById(id: string, userId: string, role: string) {
    const ticket = await prisma.supportTicket.findUnique({
      where: { id },
      include: { bonPlanOrder: orderSummary, messages: { orderBy: { createdAt: 'asc' } } },
    });
    if (!ticket || !ticket.bonPlanOrderId) throw new NotFoundError('Réclamation introuvable', 'TICKET_NOT_FOUND');
    if (ticket.userId !== userId && !admin(role)) throw new ForbiddenError('Accès refusé', 'FORBIDDEN');
    return ticket;
  }

  async resolve(id: string, actorId: string, role: string, data: ResolveBonPlanTicketDTO) {
    if (!admin(role)) throw new ForbiddenError('Accès refusé', 'FORBIDDEN');
    const initial = await prisma.supportTicket.findUnique({ where: { id } });
    if (!initial || !initial.bonPlanOrderId) throw new NotFoundError('Réclamation introuvable', 'TICKET_NOT_FOUND');
    const orderId = initial.bonPlanOrderId;
    return prisma.$transaction(async (tx) => {
      // Même ordre de verrouillage que la création : commande puis réclamation.
      const order = await lockBonPlanOrder(tx, orderId);
      const ticket = await tx.supportTicket.update({
        where: { id },
        data: {
          status: data.status,
          resolutionNote: data.resolutionNote,
          ...((CLOSING_STATUSES as readonly string[]).includes(data.status)
            ? { resolvedAt: new Date(), resolvedBy: actorId }
            : {}),
        },
      });
      if ((ACTIVE_STATUSES as readonly string[]).includes(data.status)) {
        // Réouverture (ex. RESOLVED -> IN_PROGRESS) : rebloque le règlement,
        // sinon une réclamation rouverte laisserait la commande payable.
        await tx.bonPlanOrder.update({
          where: { id: orderId },
          data: { payoutBlockedAt: order.payoutBlockedAt ?? new Date() },
        });
      } else if ((CLOSING_STATUSES as readonly string[]).includes(data.status)) {
        const stillBlocking = await tx.supportTicket.count({
          where: { bonPlanOrderId: orderId, id: { not: id }, status: { in: [...ACTIVE_STATUSES] } },
        });
        const refund = await tx.bonPlanRefund.findUnique({ where: { orderId } });
        if (!stillBlocking && refund?.status !== 'OPEN') {
          await tx.bonPlanOrder.update({ where: { id: orderId }, data: { payoutBlockedAt: null } });
        }
      }
      return ticket;
    });
  }
}

export default new BonPlanTicketService();
