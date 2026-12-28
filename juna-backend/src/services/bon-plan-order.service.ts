import { BonPlanOrderStatus, Prisma } from '@prisma/client';
import prisma from '@/config/database';
import { NotFoundError, ForbiddenError, ConflictError } from '@/utils/errors.util';
import { enqueueBonPlanRefusal, enqueueBonPlanReceipt } from './bon-plan-event.service';

export async function lockBonPlanOrder(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT "id" FROM "bon_plan_orders" WHERE "id" = ${id}::uuid FOR UPDATE`;
  const order = await tx.bonPlanOrder.findUnique({ where: { id } });
  if (!order) throw new NotFoundError('Commande Bons plans introuvable', 'BON_PLAN_ORDER_NOT_FOUND');
  return order;
}

const CLAIM_BLOCKING_STATUSES = ['OPEN', 'IN_PROGRESS', 'ESCALATED'] as const;

export class BonPlanOrderService {
  private async requireOwnedOrder(tx: Prisma.TransactionClient, orderId: string, providerUserId: string) {
    const order = await lockBonPlanOrder(tx, orderId);
    const provider = await tx.provider.findUnique({ where: { userId: providerUserId } });
    if (!provider || order.providerId !== provider.id) {
      throw new ForbiddenError("Vous n'êtes pas autorisé à agir sur cette commande", 'FORBIDDEN');
    }
    return order;
  }

  // Idempotent : accepter une commande déjà acceptée est un no-op, jamais une erreur.
  async accept(orderId: string, providerUserId: string) {
    return prisma.$transaction(async (tx) => {
      const order = await this.requireOwnedOrder(tx, orderId, providerUserId);
      if (order.status === BonPlanOrderStatus.ACCEPTED) return order;
      if (order.status !== BonPlanOrderStatus.PAID) {
        throw new ConflictError('Cette commande ne peut plus être acceptée.', 'BON_PLAN_ORDER_CANNOT_BE_ACCEPTED');
      }
      return tx.bonPlanOrder.update({
        where: { id: orderId },
        data: { status: BonPlanOrderStatus.ACCEPTED, acceptedAt: new Date() },
      });
    });
  }

  // Un refus d'une commande déjà payée ouvre automatiquement un suivi de
  // remboursement et bloque son règlement (§2.5, §8) — jamais de reversement
  // au restaurant pour une commande refusée.
  async refuse(orderId: string, providerUserId: string, reason?: string) {
    return prisma.$transaction(async (tx) => {
      const order = await this.requireOwnedOrder(tx, orderId, providerUserId);
      if (order.status !== BonPlanOrderStatus.PAID) {
        throw new ConflictError('Cette commande ne peut plus être refusée.', 'BON_PLAN_ORDER_CANNOT_BE_REFUSED');
      }
      const updated = await tx.bonPlanOrder.update({
        where: { id: orderId },
        data: {
          status: BonPlanOrderStatus.REFUND_PENDING,
          refusedAt: new Date(),
          refusalReason: reason?.trim() || 'PROVIDER_REFUSED',
          payoutBlockedAt: new Date(),
        },
      });
      await tx.bonPlanRefund.create({
        data: {
          orderId,
          amount: order.totalAmount,
          reason: reason?.trim() || 'Commande refusée par le restaurant après paiement.',
        },
      });
      await enqueueBonPlanRefusal(tx, updated.id);
      return updated;
    });
  }

  // Idempotent : confirmer une commande déjà reçue renvoie le même résultat
  // sans ré-émettre de notification. Jamais d'auto-réception en V1 — voir
  // docs/les-bons-plans.md §12 (point explicitement reporté par le fondateur).
  async confirmReceived(orderId: string, userId: string) {
    const result = await prisma.$transaction(async (tx) => {
      const order = await lockBonPlanOrder(tx, orderId);
      if (order.userId !== userId) throw new ForbiddenError('Accès refusé', 'FORBIDDEN');
      if (order.receivedConfirmedAt) return order;
      if (order.status !== BonPlanOrderStatus.ACCEPTED) {
        throw new ConflictError(
          "Cette commande doit d'abord être acceptée par le restaurant.",
          'BON_PLAN_ORDER_NOT_ACCEPTED'
        );
      }
      if (await this.hasBlockingClaim(tx, orderId)) {
        throw new ConflictError(
          'Une réclamation est ouverte sur cette commande : contactez le support.',
          'BON_PLAN_ORDER_CLAIM_BLOCKING'
        );
      }
      const updated = await tx.bonPlanOrder.update({
        where: { id: orderId },
        data: {
          status: BonPlanOrderStatus.COMPLETED,
          receivedConfirmedAt: new Date(),
          receivedConfirmedBy: 'CLIENT',
        },
      });
      await enqueueBonPlanReceipt(tx, updated.id);
      return updated;
    });
    return result;
  }

  private async hasBlockingClaim(tx: Prisma.TransactionClient, orderId: string) {
    const blocking = await tx.supportTicket.findFirst({
      where: { bonPlanOrderId: orderId, status: { in: [...CLAIM_BLOCKING_STATUSES] } },
    });
    return !!blocking;
  }

  async listForUser(userId: string) {
    return prisma.bonPlanOrder.findMany({
      where: { userId },
      include: { lines: true, provider: { select: { businessName: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async listForProvider(providerUserId: string) {
    const provider = await prisma.provider.findUnique({ where: { userId: providerUserId } });
    if (!provider) throw new NotFoundError('Restaurant introuvable', 'PROVIDER_NOT_FOUND');
    return prisma.bonPlanOrder.findMany({
      where: { providerId: provider.id },
      // Le restaurant doit pouvoir joindre le client (livraison, retrait).
      include: { user: { select: { id: true, name: true, email: true, phone: true } }, lines: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  // Vue support/admin, toutes commandes Bons plans confondues — lecture seule.
  async listForAdmin(opts: { status?: BonPlanOrderStatus; providerId?: string; search?: string; page?: number; limit?: number } = {}) {
    const page = Math.max(1, opts.page ?? 1);
    const limit = Math.min(50, Math.max(1, opts.limit ?? 20));
    const where: Prisma.BonPlanOrderWhereInput = {
      ...(opts.status ? { status: opts.status } : {}),
      ...(opts.providerId ? { providerId: opts.providerId } : {}),
      ...(opts.search ? { orderNumber: { contains: opts.search, mode: 'insensitive' } } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.bonPlanOrder.findMany({
        where,
        include: {
          user: { select: { name: true, email: true } },
          provider: { select: { businessName: true } },
          lines: true,
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.bonPlanOrder.count({ where }),
    ]);
    return { items, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
  }

  async getById(orderId: string, userId: string, userRole: string) {
    const order = await prisma.bonPlanOrder.findUnique({
      where: { id: orderId },
      include: {
        user: { select: { id: true, name: true, email: true, phone: true } },
        provider: { select: { id: true, businessName: true } },
        lines: true,
        refund: true,
      },
    });
    if (!order) throw new NotFoundError('Commande Bons plans introuvable', 'BON_PLAN_ORDER_NOT_FOUND');
    if (order.userId === userId || userRole === 'ADMIN' || userRole === 'SUPER_ADMIN') return order;
    const provider = await prisma.provider.findUnique({ where: { userId } });
    if (provider && order.providerId === provider.id) return order;
    throw new ForbiddenError('Accès refusé', 'FORBIDDEN');
  }
}

export default new BonPlanOrderService();
