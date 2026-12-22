import { Prisma, OrderStatus } from '@prisma/client';
import prisma from '@/config/database';
import orderRepository from '@/repositories/order.repository';
import { lockPaymentOrder } from '@/utils/payment-lock.util';
import { completeJunaReceipt } from '@/utils/juna-receipt.util';
import { restoreReservedCreditsOnce } from '@/utils/juna-credit.util';
import { buildJunaOrderMealSnapshot } from '@/utils/juna-order-snapshot.util';
import { NotFoundError, ForbiddenError, ConflictError, ValidationError } from '@/utils/errors.util';
import type { CreateJunaOrderDTO } from '@/validators/juna.validator';

const EIGHT_HOURS_MS = 8 * 3600000;
const COMMISSION_RATE = 0.05; // Taux fixe validé — pas de commission variable par offre.

export async function lockJunaPurchase(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT "id" FROM "juna_purchases" WHERE "id" = ${id}::uuid FOR UPDATE`;
  const purchase = await tx.junaPurchase.findUnique({ where: { id }, include: { checkout: true } });
  if (!purchase) throw new NotFoundError('Pass Juna introuvable', 'JUNA_PURCHASE_NOT_FOUND');
  return purchase;
}

// Persist the original normalized intent. Do not compare against mealId:
// its FK becomes null when the restaurant deletes the live catalog entry.
function orderIntent(data: CreateJunaOrderDTO) {
  const text = (value: string | null | undefined) => value?.trim() || null;
  return {
    version: 1,
    junaPurchaseId: data.junaPurchaseId.toLowerCase(),
    mealId: data.mealId.toLowerCase(),
    quantity: data.quantity,
    deliveryMethod: data.deliveryMethod,
    deliveryAddress: text(data.deliveryAddress),
    deliveryCity: text(data.deliveryCity),
    pickupLocation: text(data.pickupLocation),
  };
}

function assertSameOrderIntent(order: { junaRequestSnapshot: Prisma.JsonValue }, data: CreateJunaOrderDTO) {
  const snapshot = order.junaRequestSnapshot;
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    // A historical row whose meal was already deleted before the migration
    // cannot be reconstructed safely. Never invent a meal ID or debit again.
    throw new ConflictError('Cette ancienne commande doit être vérifiée avant reprise.', 'JUNA_ORDER_REQUEST_UNVERIFIABLE');
  }
  const expected = orderIntent(data);
  if (!Object.entries(expected).every(([key, value]) => snapshot[key] === value)) {
    throw new ConflictError('Ce jeton de requête correspond à une commande différente.', 'JUNA_ORDER_REQUEST_CONFLICT');
  }
}

export class JunaOrderService {
  async create(userId: string, data: CreateJunaOrderDTO) {
    const existing = await prisma.order.findUnique({
      where: { userId_junaClientRequestId: { userId, junaClientRequestId: data.clientRequestId } },
    });
    if (existing) {
      assertSameOrderIntent(existing, data);
      return existing;
    }

    for (let attempt = 0; attempt < 8; attempt++) {
      try {
        return await this.createOnce(userId, data);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' &&
            Array.isArray(error.meta?.target) && error.meta.target.includes('junaClientRequestId')) {
          const retry = await prisma.order.findUnique({
            where: { userId_junaClientRequestId: { userId, junaClientRequestId: data.clientRequestId } },
          });
          if (retry) { assertSameOrderIntent(retry, data); return retry; }
        }
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002' &&
          (Array.isArray(error.meta?.target) ? (error.meta.target as string[]) : []).includes('orderNumber')
        ) {
          // Defensive retry for a manually imported/legacy collision. The next
          // attempt consumes a new sequence value, never the same count()+1.
          await new Promise((resolve) => setTimeout(resolve, 5 + Math.random() * 25));
          continue;
        }
        throw error;
      }
    }
    throw new ConflictError('Impossible de générer un numéro de commande, réessayez.', 'ORDER_NUMBER_CONFLICT');
  }

  private async createOnce(userId: string, data: CreateJunaOrderDTO) {
    return prisma.$transaction(async (tx) => {
      const purchase = await lockJunaPurchase(tx, data.junaPurchaseId);
      if (purchase.userId !== userId) throw new ForbiddenError('Accès refusé', 'FORBIDDEN');

      // Une reprise concurrente a pu créer la commande pendant qu'on attendait le verrou.
      const retry = await tx.order.findUnique({
        where: { userId_junaClientRequestId: { userId, junaClientRequestId: data.clientRequestId } },
      });
      if (retry) {
        assertSameOrderIntent(retry, data);
        return retry;
      }

      if (purchase.expiresAt <= new Date()) {
        throw new ValidationError('Ce pass Juna a expiré.', 'JUNA_PURCHASE_EXPIRED');
      }
      if (purchase.mealsRemaining < data.quantity) {
        throw new ConflictError('Crédits insuffisants sur ce pass.', 'JUNA_INSUFFICIENT_CREDITS');
      }

      const itemsSnapshot = (purchase.checkout.itemsSnapshot as Array<{ mealId: string }> | null) ?? [];
      if (!itemsSnapshot.some((item) => item.mealId === data.mealId)) {
        throw new ValidationError('Ce plat ne fait pas partie des droits achetés sur ce pass.', 'JUNA_MEAL_NOT_INCLUDED');
      }

      const meal = await tx.meal.findUnique({ where: { id: data.mealId }, include: { provider: true } });
      if (!meal) throw new NotFoundError('Plat introuvable', 'MEAL_NOT_FOUND');
      if (!meal.isActive || meal.provider.status !== 'APPROVED') {
        throw new ValidationError('Ce plat n\'est plus disponible.', 'JUNA_MEAL_UNAVAILABLE');
      }
      if (data.deliveryMethod === 'DELIVERY' && !meal.provider.acceptsDelivery) {
        throw new ValidationError('Ce restaurant ne propose pas la livraison.', 'JUNA_DELIVERY_METHOD_UNAVAILABLE');
      }
      if (data.deliveryMethod === 'PICKUP' && !meal.provider.acceptsPickup) {
        throw new ValidationError('Ce restaurant ne propose pas le retrait sur place.', 'JUNA_DELIVERY_METHOD_UNAVAILABLE');
      }

      // Toujours le prix restaurant courant, jamais celui figé à l'achat du pass.
      const snapshot = buildJunaOrderMealSnapshot(meal, data.quantity);
      const commission = Math.round(snapshot.mealUnitPriceSnapshot * COMMISSION_RATE) * data.quantity;
      const amount = snapshot.mealUnitPriceSnapshot * data.quantity;
      const providerAmount = amount - commission;

      const orderNumber = await orderRepository.getNextOrderNumber(tx);
      const now = new Date();
      const order = await tx.order.create({
        data: {
          userId,
          junaPurchaseId: purchase.id,
          mealId: data.mealId,
          orderNumber,
          amount,
          providerAmount,
          junaCommissionAmount: commission,
          status: OrderStatus.PENDING,
          deliveryMethod: data.deliveryMethod,
          deliveryAddress: data.deliveryAddress,
          deliveryCity: data.deliveryCity,
          pickupLocation: data.pickupLocation,
          junaClientRequestId: data.clientRequestId,
          junaRequestSnapshot: orderIntent(data),
          autoConfirmAt: new Date(now.getTime() + EIGHT_HOURS_MS),
          ...snapshot,
        },
      });

      await tx.junaCreditMovement.create({
        data: { purchaseId: purchase.id, orderId: order.id, type: 'RESERVED', quantity: data.quantity },
      });
      await tx.junaPurchase.update({
        where: { id: purchase.id },
        data: { mealsRemaining: { decrement: data.quantity } },
      });

      return order;
    });
  }

  private async requireOwnedOrder(tx: Prisma.TransactionClient, orderId: string, providerUserId: string) {
    await lockPaymentOrder(tx, orderId);
    const order = await tx.order.findUnique({ where: { id: orderId } });
    if (!order || !order.junaPurchaseId) throw new NotFoundError('Commande Juna introuvable', 'ORDER_NOT_FOUND');
    const provider = await tx.provider.findUnique({ where: { userId: providerUserId } });
    if (!provider || order.junaProviderIdSnapshot !== provider.id) {
      throw new ForbiddenError("Vous n'êtes pas autorisé à agir sur cette commande", 'FORBIDDEN');
    }
    return order;
  }

  // Idempotent : accepter une commande déjà acceptée est un no-op, jamais une erreur.
  async accept(orderId: string, providerUserId: string) {
    return prisma.$transaction(async (tx) => {
      const order = await this.requireOwnedOrder(tx, orderId, providerUserId);
      if (order.status === OrderStatus.ACCEPTED) return order;
      if (order.status !== OrderStatus.PENDING) {
        throw new ConflictError('Cette commande ne peut plus être acceptée.', 'ORDER_CANNOT_BE_ACCEPTED');
      }
      const acceptedAt = new Date();
      const late = !order.autoConfirmAt || acceptedAt > order.autoConfirmAt;
      return tx.order.update({ where: { id: orderId }, data: {
        status: OrderStatus.ACCEPTED, acceptedAt,
        ...(late ? { junaAutoConfirmBlockedAt: order.junaAutoConfirmBlockedAt ?? acceptedAt,
          junaAutoConfirmBlockReason: order.junaAutoConfirmBlockReason ?? 'LATE_ACCEPTANCE' } : {}),
      } });
    });
  }

  async refuse(orderId: string, providerUserId: string, reason?: string) {
    return prisma.$transaction(async (tx) => {
      const order = await this.requireOwnedOrder(tx, orderId, providerUserId);
      if (order.status !== OrderStatus.PENDING) {
        throw new ConflictError('Cette commande ne peut plus être refusée.', 'ORDER_CANNOT_BE_REFUSED');
      }
      const refused = await tx.order.update({
        where: { id: orderId },
        data: {
          status: OrderStatus.CANCELLED,
          refusedAt: new Date(),
          cancelledAt: new Date(),
          cancellationReason: reason ?? 'PROVIDER_REFUSED',
        },
      });
      await restoreReservedCreditsOnce(tx, order);
      return refused;
    });
  }

  // Idempotent : confirmer une commande déjà reçue (client ou auto) renvoie le même résultat.
  async confirmReceived(orderId: string, userId: string) {
    return prisma.$transaction(async (tx) => {
      await lockPaymentOrder(tx, orderId);
      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order || !order.junaPurchaseId) throw new NotFoundError('Commande Juna introuvable', 'ORDER_NOT_FOUND');
      if (order.userId !== userId) throw new ForbiddenError('Accès refusé', 'FORBIDDEN');
      if (order.receivedConfirmedAt) return order;
      if (order.status !== OrderStatus.ACCEPTED) {
        throw new ConflictError("Cette commande doit d'abord être acceptée par le restaurant.", 'JUNA_ORDER_NOT_ACCEPTED');
      }
      if (await this.hasBlockingClaim(tx, orderId)) {
        throw new ConflictError('Une réclamation est ouverte sur cette commande : contactez le support.', 'JUNA_ORDER_CLAIM_BLOCKING');
      }
      return completeJunaReceipt(tx, order, 'CLIENT');
    });
  }

  private async hasBlockingClaim(tx: Prisma.TransactionClient, orderId: string) {
    const blocking = await tx.supportTicket.findFirst({
      where: { orderId, status: { in: ['OPEN', 'IN_PROGRESS', 'ESCALATED'] } },
    });
    return !!blocking;
  }

  // Cron de rattrapage : ne borne jamais la recherche au jour courant, pour
  // traiter aussi les échéances anciennes après un redémarrage.
  async autoConfirmDue(limit = 100) {
    const due = await prisma.order.findMany({
      where: {
        junaPurchaseId: { not: null },
        status: OrderStatus.ACCEPTED,
        autoConfirmAt: { lte: new Date() },
        receivedConfirmedAt: null,
        junaAutoConfirmBlockedAt: null,
        junaPayoutBlockedAt: null,
        acceptedAt: { not: null, lte: prisma.order.fields.autoConfirmAt },
        // A claim history requires an explicit client/support decision, even if closed.
        tickets: { none: {} },
      },
      orderBy: [{ autoConfirmAt: 'asc' }, { id: 'asc' }],
      take: Math.max(1, Math.min(1000, Math.trunc(limit) || 100)),
    });
    for (const order of due) {
      try {
        await this.autoConfirmOne(order.id);
      } catch (error) {
        console.error('[JunaOrder] Auto-confirmation failed for order %s: %s', order.id, error instanceof Error ? error.message : 'unknown error');
      }
    }
  }

  private async autoConfirmOne(orderId: string) {
    return prisma.$transaction(async (tx) => {
      await lockPaymentOrder(tx, orderId);
      // Toutes les conditions sont revérifiées sous verrou : une acceptation,
      // réception ou annulation concurrente a pu changer l'état entre la
      // sélection du lot et ce verrou.
      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (
        !order ||
        !order.junaPurchaseId ||
        order.junaAutoConfirmBlockedAt ||
        order.junaPayoutBlockedAt ||
        !order.acceptedAt ||
        (order.autoConfirmAt && order.acceptedAt > order.autoConfirmAt) ||
        order.status !== OrderStatus.ACCEPTED ||
        order.receivedConfirmedAt ||
        !order.autoConfirmAt ||
        order.autoConfirmAt > new Date()
      ) {
        return null;
      }
      // Also protects legacy tickets inserted before the support API existed.
      if (await tx.supportTicket.count({ where: { orderId } })) return null;
      return completeJunaReceipt(tx, order, 'AUTOMATIC');
    });
  }

  async listForUser(userId: string) {
    return prisma.order.findMany({
      where: { userId, junaPurchaseId: { not: null } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async listForProvider(providerUserId: string) {
    const provider = await prisma.provider.findUnique({ where: { userId: providerUserId } });
    if (!provider) throw new NotFoundError('Restaurant introuvable', 'PROVIDER_NOT_FOUND');
    return prisma.order.findMany({
      where: { junaProviderIdSnapshot: provider.id },
      // Le restaurant doit pouvoir joindre le client (livraison, retrait) —
      // mêmes champs que pour une commande d'abonnement (order.repository.ts).
      include: { user: { select: { id: true, name: true, email: true, phone: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  // Vue support/admin, toutes commandes Juna confondues — lecture seule.
  async listForAdmin(opts: { status?: OrderStatus; providerId?: string; search?: string; page?: number; limit?: number } = {}) {
    const page = Math.max(1, opts.page ?? 1);
    const limit = Math.min(50, Math.max(1, opts.limit ?? 20));
    const where: Prisma.OrderWhereInput = {
      junaPurchaseId: { not: null },
      ...(opts.status ? { status: opts.status } : {}),
      ...(opts.providerId ? { junaProviderIdSnapshot: opts.providerId } : {}),
      ...(opts.search ? { orderNumber: { contains: opts.search, mode: 'insensitive' } } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.order.findMany({
        where,
        include: { user: { select: { name: true, email: true } } },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.order.count({ where }),
    ]);
    return { items, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
  }

  async getById(orderId: string, userId: string, userRole: string) {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { user: { select: { id: true, name: true, email: true, phone: true } } },
    });
    if (!order || !order.junaPurchaseId) throw new NotFoundError('Commande Juna introuvable', 'ORDER_NOT_FOUND');
    if (order.userId === userId || userRole === 'ADMIN' || userRole === 'SUPER_ADMIN') return order;
    const provider = await prisma.provider.findUnique({ where: { userId } });
    if (provider && order.junaProviderIdSnapshot === provider.id) return order;
    throw new ForbiddenError('Accès refusé', 'FORBIDDEN');
  }
}

export default new JunaOrderService();
