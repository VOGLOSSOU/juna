import prisma from '@/config/database';
import { Prisma, QrestoOrderStatus } from '@prisma/client';

const ACTIVE_STATUSES: QrestoOrderStatus[] = ['pending', 'preparing', 'ready'];

export class QrestoOrderRepository {
  listActive(restaurantId: string) {
    return prisma.qrestoOrder.findMany({
      where: { restaurantId, status: { in: ACTIVE_STATUSES } },
      orderBy: { createdAt: 'asc' },
    });
  }
  listForSession(sessionId: string) {
    return prisma.qrestoOrder.findMany({ where: { sessionId }, orderBy: { createdAt: 'asc' } });
  }
  // Une seule requête pour toutes les tables occupées du restaurant (y
  // compris commandes servies/annulées, nécessaires au calcul de l'addition)
  // — remplace un appel par table, qui sature vite la limite de requêtes.
  listForOpenSessions(restaurantId: string) {
    return prisma.qrestoOrder.findMany({
      where: { restaurantId, session: { closedAt: null } },
      orderBy: { createdAt: 'asc' },
    });
  }
  async countForRestaurant(restaurantId: string) {
    return prisma.qrestoOrder.count({ where: { restaurantId } });
  }
  create(
    tx: Prisma.TransactionClient,
    data: {
      sessionId: string;
      restaurantId: string;
      tableNumber: number;
      orderNumber: string;
      items: Prisma.InputJsonValue;
      kitchenNote?: string;
      clientRequestId?: string;
    }
  ) {
    return tx.qrestoOrder.create({ data: { ...data, status: 'pending' } });
  }
  findById(restaurantId: string, orderId: string) {
    return prisma.qrestoOrder.findFirst({ where: { id: orderId, restaurantId } });
  }
  // Reprise après réponse perdue : une création déjà passée avec ce jeton
  // est renvoyée telle quelle, jamais recréée.
  findByClientRequestId(restaurantId: string, clientRequestId: string) {
    return prisma.qrestoOrder.findUnique({
      where: { restaurantId_clientRequestId: { restaurantId, clientRequestId } },
    });
  }
  updateStatus(orderId: string, status: QrestoOrderStatus) {
    return prisma.qrestoOrder.update({ where: { id: orderId }, data: { status } });
  }
  cancel(orderId: string, reason?: string) {
    return prisma.qrestoOrder.update({
      where: { id: orderId },
      data: { status: 'cancelled', cancellationReason: reason },
    });
  }
}

export default new QrestoOrderRepository();
