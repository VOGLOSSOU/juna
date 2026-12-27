import prisma from '@/config/database';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/utils/errors.util';
import { lockPaymentOrder } from '@/utils/payment-lock.util';
import { restoreReservedCreditsOnce } from '@/utils/juna-credit.util';
import { completeJunaReceipt } from '@/utils/juna-receipt.util';
import { lockJunaPurchase } from './juna-order.service';
import type { CreateJunaTicketDTO, ResolveJunaTicketDTO, TicketListDTO } from '@/validators/ticket.validator';

const admin = (role: string) => role === 'ADMIN' || role === 'SUPER_ADMIN';
const activeStatuses = ['OPEN', 'IN_PROGRESS', 'ESCALATED'] as const;
const orderSummary = { select: { id: true, orderNumber: true, mealNameSnapshot: true, status: true } } as const;

export class TicketService {
  // First support scope: customer claims about their own Juna orders only.
  async create(userId: string, data: CreateJunaTicketDTO) {
    return prisma.$transaction(async tx => {
      await lockPaymentOrder(tx, data.orderId);
      const order = await tx.order.findUnique({ where: { id: data.orderId } });
      if (!order || !order.junaPurchaseId) throw new NotFoundError('Commande Juna introuvable', 'ORDER_NOT_FOUND');
      if (order.userId !== userId) throw new ForbiddenError('Accès refusé', 'FORBIDDEN');
      if (order.status === 'CANCELLED') throw new ConflictError('Cette commande est déjà annulée.', 'ORDER_ALREADY_CANCELLED');
      const ticket = await tx.supportTicket.create({ data: { ...data, userId } });
      await tx.order.update({ where: { id: order.id }, data: {
        junaAutoConfirmBlockedAt: order.junaAutoConfirmBlockedAt ?? new Date(),
        junaAutoConfirmBlockReason: order.junaAutoConfirmBlockReason ?? 'CLAIM',
        junaPayoutBlockedAt: order.junaPayoutBlockedAt ?? new Date(),
      } });
      return ticket;
    });
  }

  async list(userId: string, role: string, query: TicketListDTO, all = false) {
    if (all && !admin(role)) throw new ForbiddenError('Accès refusé', 'FORBIDDEN');
    const where = {
      ...(all ? {} : { userId }),
      ...(query.status ? { status: query.status } : {}),
      ...(query.orderId ? { orderId: query.orderId } : {}),
    };
    const [items, total] = await prisma.$transaction([
      prisma.supportTicket.findMany({ where, include: { order: orderSummary },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: query.limit, skip: (query.page - 1) * query.limit }),
      prisma.supportTicket.count({ where }),
    ]);
    return { items, total, page: query.page, limit: query.limit };
  }

  async getById(id: string, userId: string, role: string) {
    const ticket = await prisma.supportTicket.findUnique({ where: { id }, include: { order: orderSummary, messages: { orderBy: { createdAt: 'asc' } } } });
    if (!ticket) throw new NotFoundError('Réclamation introuvable', 'TICKET_NOT_FOUND');
    if (ticket.userId !== userId && !admin(role)) throw new ForbiddenError('Accès refusé', 'FORBIDDEN');
    return ticket;
  }

  async resolve(id: string, actorId: string, role: string, data: ResolveJunaTicketDTO) {
    if (!admin(role)) throw new ForbiddenError('Accès refusé', 'FORBIDDEN');
    if (data.action === 'EXTEND_VALIDITY' && (!Number.isInteger(data.extensionDays) || data.extensionDays! < 1 || data.extensionDays! > 365)) {
      throw new ValidationError('La prolongation doit être un nombre entier de 1 à 365 jours.', 'INVALID_EXTENSION_DAYS');
    }
    const initial = await prisma.supportTicket.findUnique({ where: { id } });
    if (!initial?.orderId) throw new NotFoundError('Réclamation Juna introuvable', 'TICKET_NOT_FOUND');
    return prisma.$transaction(async tx => {
      // Same lock order as receipt, cancellation, claim creation and future payouts.
      await lockPaymentOrder(tx, initial.orderId!);
      const ticket = await tx.supportTicket.findUniqueOrThrow({ where: { id } });
      const order = await tx.order.findUniqueOrThrow({ where: { id: initial.orderId! } });
      if (!order.junaPurchaseId) throw new NotFoundError('Réclamation Juna introuvable', 'TICKET_NOT_FOUND');
      if (ticket.resolution) {
        const followsExtension = ticket.resolution === 'EXTEND_VALIDITY' && ['CONFIRM_RECEIVED', 'CANCEL_ORDER'].includes(data.action);
        if (ticket.resolution !== data.action && ticket.resolution !== 'NO_ORDER_CHANGE' && !followsExtension) throw new ConflictError('Cette réclamation a déjà une décision.', 'TICKET_ALREADY_RESOLVED');
        if (ticket.resolution === data.action) return ticket;
      }
      if (data.action !== 'NO_ORDER_CHANGE') {
        const other = await tx.supportTicket.count({ where: { orderId: order.id, id: { not: id }, status: { in: [...activeStatuses] } } });
        if (other) throw new ConflictError('Traitez les autres réclamations ouvertes avant cette décision.', 'JUNA_ORDER_CLAIM_BLOCKING');
      }
      let extensionAudit: { extensionDays: number; previousExpiresAt: string; expiresAt: string } | undefined;
      if (data.action === 'CONFIRM_RECEIVED') {
        await completeJunaReceipt(tx, order, 'SUPPORT');
        // Explicit administrative decision, including a hold raised after receipt.
        await tx.order.update({ where: { id: order.id }, data: { junaPayoutBlockedAt: null } });
      } else if (data.action === 'CANCEL_ORDER') {
        if (!['PENDING', 'ACCEPTED'].includes(order.status) || order.receivedConfirmedAt) {
          throw new ConflictError('Cette commande ne peut pas être annulée de cette façon.', 'ORDER_CANNOT_BE_CANCELLED');
        }
        const payout = await tx.payoutOrder.findUnique({ where: { orderId: order.id } });
        const standalone = await tx.payout.findUnique({ where: { orderId: order.id } });
        if (payout || standalone) throw new ConflictError('Un versement doit être vérifié avant annulation.', 'JUNA_PAYOUT_REVIEW_REQUIRED');
        await tx.order.update({ where: { id: order.id }, data: {
          status: 'CANCELLED', cancelledAt: new Date(), cancellationReason: data.note,
          junaPayoutBlockedAt: null,
        } });
        await restoreReservedCreditsOnce(tx, order);
      } else if (data.action === 'EXTEND_VALIDITY') {
        // Prolonge depuis l'échéance actuelle du pass, jamais depuis
        // aujourd'hui — une indisponibilité ne doit jamais raccourcir ce
        // qu'il restait au client. Ne confirme ni n'annule cette commande :
        // ses blocages restent en place, à traiter par une autre décision.
        const purchase = await lockJunaPurchase(tx, order.junaPurchaseId);
        const expiresAt = new Date(purchase.expiresAt.getTime() + data.extensionDays! * 86400000);
        extensionAudit = { extensionDays: data.extensionDays!, previousExpiresAt: purchase.expiresAt.toISOString(), expiresAt: expiresAt.toISOString() };
        await tx.junaPurchase.update({ where: { id: purchase.id }, data: { expiresAt } });
        await tx.order.update({ where: { id: order.id }, data: {
          junaAutoConfirmBlockedAt: order.junaAutoConfirmBlockedAt ?? new Date(),
          junaAutoConfirmBlockReason: order.junaAutoConfirmBlockReason ?? 'CLAIM',
          junaPayoutBlockedAt: order.junaPayoutBlockedAt ?? new Date(),
        } });
      } else {
        // Closing alone must keep the order off automatic receipt and payouts.
        await tx.order.update({ where: { id: order.id }, data: {
          junaAutoConfirmBlockedAt: order.junaAutoConfirmBlockedAt ?? new Date(),
          junaAutoConfirmBlockReason: order.junaAutoConfirmBlockReason ?? 'CLAIM',
          junaPayoutBlockedAt: order.junaPayoutBlockedAt ?? new Date(),
        } });
      }
      await tx.ticketMessage.create({ data: {
        ticketId: id, senderId: actorId,
        message: `Décision du support : ${data.action}. ${data.note}`,
        attachments: { kind: 'JUNA_CLAIM_DECISION', action: data.action, ...(extensionAudit ?? {}) },
      } });
      return tx.supportTicket.update({ where: { id }, data: {
        status: 'RESOLVED', resolvedAt: new Date(), resolvedBy: actorId,
        resolution: data.action, resolutionNote: data.note,
      } });
    });
  }
}
export default new TicketService();
