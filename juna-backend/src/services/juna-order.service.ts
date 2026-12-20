import { Prisma, OrderStatus } from '@prisma/client';
import prisma from '@/config/database';
import orderRepository from '@/repositories/order.repository';
import { lockPaymentOrder } from '@/utils/payment-lock.util';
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

// Un même jeton client rejoué avec un contenu différent (plat, quantité, pass,
// mode de réception...) n'est jamais une reprise légitime : le signaler plutôt
// que de retourner silencieusement l'ancienne commande.
function assertSameOrderIntent(order: { junaPurchaseId: string | null; mealId: string | null; junaQuantity: number | null;
  deliveryMethod: string; deliveryAddress: string | null; deliveryCity: string | null; pickupLocation: string | null },
  data: CreateJunaOrderDTO) {
  const matches =
    order.junaPurchaseId === data.junaPurchaseId &&
    order.mealId === data.mealId &&
    order.junaQuantity === data.quantity &&
    order.deliveryMethod === data.deliveryMethod &&
    (order.deliveryAddress ?? null) === (data.deliveryAddress ?? null) &&
    (order.deliveryCity ?? null) === (data.deliveryCity ?? null) &&
    (order.pickupLocation ?? null) === (data.pickupLocation ?? null);
  if (!matches) {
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
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002' &&
          (Array.isArray(error.meta?.target) ? (error.meta.target as string[]) : []).includes('orderNumber')
        ) {
          // Un peu d'aléa : deux tentatives concurrentes retentant en lockstep
          // sans cela peuvent se recroiser indéfiniment sur le même numéro.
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
      return tx.order.update({ where: { id: orderId }, data: { status: OrderStatus.ACCEPTED, acceptedAt: new Date() } });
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
      orderBy: { createdAt: 'desc' },
    });
  }

  async getById(orderId: string, userId: string, userRole: string) {
    const order = await prisma.order.findUnique({ where: { id: orderId } });
    if (!order || !order.junaPurchaseId) throw new NotFoundError('Commande Juna introuvable', 'ORDER_NOT_FOUND');
    if (order.userId === userId || userRole === 'ADMIN' || userRole === 'SUPER_ADMIN') return order;
    const provider = await prisma.provider.findUnique({ where: { userId } });
    if (provider && order.junaProviderIdSnapshot === provider.id) return order;
    throw new ForbiddenError('Accès refusé', 'FORBIDDEN');
  }
}

export default new JunaOrderService();
