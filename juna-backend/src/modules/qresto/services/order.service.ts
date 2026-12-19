import prisma from '@/config/database';
import { Prisma, QrestoOrderStatus } from '@prisma/client';
import restaurantRepository from '../repositories/restaurant.repository';
import tableRepository from '../repositories/table.repository';
import orderRepository from '../repositories/order.repository';
import menuRepository from '../repositories/menu.repository';
import paymentRepository from '../repositories/payment.repository';
import { NotFoundError, ConflictError } from '@/utils/errors.util';
import { broadcastQresto } from '../realtime';
import { canRoleTransitionOrder, canCancelOrder } from '../domain/stateMachine';
import { CreateOrderDTO } from '../validators/order.validator';

async function requireRestaurant(slug: string) {
  const restaurant = await restaurantRepository.findBySlug(slug);
  if (!restaurant) throw new NotFoundError('Restaurant introuvable.', 'RESTAURANT_NOT_FOUND');
  return restaurant;
}

function emit(
  type: 'order.created' | 'order.updated',
  restaurantId: string,
  slug: string,
  payload: Record<string, unknown>
) {
  broadcastQresto(restaurantId, { type, restaurantSlug: slug, timestamp: new Date().toISOString(), payload });
}

function orderNumberFor(count: number): string {
  return `CMD-${String(count + 1).padStart(3, '0')}`;
}

export class QrestoOrderService {
  async getActiveOrders(slug: string) {
    const restaurant = await requireRestaurant(slug);
    return orderRepository.listActive(restaurant.id);
  }

  // Toutes les commandes des sessions encore ouvertes, en un seul appel —
  // destiné aux vues qui doivent afficher l'addition de chaque table occupée
  // sans multiplier les requêtes (une par table).
  async getOrdersForOpenSessions(slug: string) {
    const restaurant = await requireRestaurant(slug);
    return orderRepository.listForOpenSessions(restaurant.id);
  }

  async getOrdersForTable(slug: string, tableNumber: number) {
    const restaurant = await requireRestaurant(slug);
    const table = await tableRepository.findByNumber(restaurant.id, tableNumber);
    if (!table) throw new NotFoundError('Table introuvable.', 'TABLE_NOT_FOUND');
    if (!table.activeSessionId) return [];
    return orderRepository.listForSession(table.activeSessionId);
  }

  async createOrder(slug: string, tableNumber: number, data: CreateOrderDTO) {
    const restaurant = await requireRestaurant(slug);

    // Reprise après réponse perdue : un envoi déjà traité avec ce jeton est
    // retourné tel quel, jamais recréé. Le client renvoie le même jeton tant
    // qu'il n'a pas reçu de réponse confirmée pour cet envoi précis.
    if (data.clientRequestId) {
      const existing = await orderRepository.findByClientRequestId(restaurant.id, data.clientRequestId);
      if (existing) return existing;
    }

    const table = await tableRepository.findByNumber(restaurant.id, tableNumber);
    if (!table) throw new NotFoundError('Table introuvable.', 'TABLE_NOT_FOUND');

    // Relecture obligatoire du catalogue : jamais confiance au nom/prix envoyés
    // par le client, qui peuvent avoir changé ou ne plus être disponibles.
    const dishes = await menuRepository.listDishes(restaurant.id);
    const dishById = new Map(dishes.map((d) => [d.id, d]));
    const resolvedItems = data.items.map((item) => {
      const dish = dishById.get(item.dishId);
      if (!dish || dish.restaurantId !== restaurant.id) {
        throw new ConflictError('Un des plats commandés est introuvable.', 'DISH_NOT_FOUND');
      }
      if (!dish.available) {
        throw new ConflictError(`"${dish.name}" n'est plus disponible.`, 'DISH_UNAVAILABLE');
      }
      return {
        dishId: dish.id,
        dishName: dish.name,
        unitPriceFcfa: dish.priceFcfa,
        quantity: item.quantity,
      };
    });

    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const order = await prisma.$transaction(async (tx) => {
          await tableRepository.lockTable(tx, table.id);
          const current = await tx.qrestoTable.findUniqueOrThrow({ where: { id: table.id } });
          // Le numéro peut avoir changé entre la lecture faite avant le verrou
          // et son acquisition (renumérotation concurrente) : une table déjà
          // libre au moment de la renumérotation a pu être renommée, et créer
          // ici une session sous l'ancien numéro la désynchroniserait de la
          // table réelle. Une renumérotation n'est elle-même possible que sur
          // une table libre (voir table.service.ts), donc ce cas ne peut
          // survenir que si aucune session n'existait encore ici.
          if (current.tableNumber !== tableNumber) {
            throw new NotFoundError('Table introuvable.', 'TABLE_NOT_FOUND');
          }
          if (current.status === 'paid') {
            throw new ConflictError(
              'Cette table est déjà payée. Veuillez attendre que le serveur libère la table.',
              'TABLE_ALREADY_PAID'
            );
          }

          let sessionId = current.activeSessionId;
          if (!sessionId) {
            const session = await tableRepository.createSession(tx, {
              restaurantId: restaurant.id,
              tableNumber,
              status: 'occupied',
            });
            sessionId = session.id;
            await tableRepository.updateTable(tx, table.id, { status: 'occupied', activeSessionId: sessionId });
          } else {
            // Un paiement Mobile Money en attente fige la note : y ajouter une
            // tournée pendant qu'un encaissement est en vol créerait un écart
            // entre ce qui a été payé et ce qui est réellement dû.
            const pendingAttempt = await paymentRepository.findPendingAttemptBySession(sessionId, tx);
            if (pendingAttempt) {
              throw new ConflictError(
                'Un paiement est en cours sur cette table : patientez avant d\'envoyer une nouvelle commande.',
                'PAYMENT_ATTEMPT_IN_PROGRESS'
              );
            }
            if (current.status === 'bill_requested') {
              await tableRepository.updateSession(tx, sessionId, { status: 'occupied' });
              await tableRepository.updateTable(tx, table.id, { status: 'occupied' });
            }
          }

          const count = await tx.qrestoOrder.count({ where: { restaurantId: restaurant.id } });
          return orderRepository.create(tx, {
            sessionId,
            restaurantId: restaurant.id,
            tableNumber,
            orderNumber: orderNumberFor(count),
            items: resolvedItems as unknown as Prisma.InputJsonValue,
            kitchenNote: data.kitchenNote,
            clientRequestId: data.clientRequestId,
          });
        });

        emit('order.created', restaurant.id, slug, { orderId: order.id, tableNumber });
        return order;
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          const target = Array.isArray(error.meta?.target) ? (error.meta.target as string[]) : [];
          if (data.clientRequestId && target.includes('clientRequestId')) {
            // Une requête concurrente avec le même jeton vient de créer la
            // commande (double-clic, deux reprises en parallèle) : la
            // renvoyer, jamais réessayer avec un nouveau numéro.
            const existing = await orderRepository.findByClientRequestId(restaurant.id, data.clientRequestId);
            if (existing) return existing;
          }
          if (target.includes('orderNumber') && attempt < 4) {
            continue; // Collision sur le numéro de commande : nouvelle tentative.
          }
        }
        throw error;
      }
    }
    throw new ConflictError('Impossible de générer un numéro de commande, réessayez.', 'ORDER_NUMBER_CONFLICT');
  }

  async updateOrderStatus(slug: string, orderId: string, status: QrestoOrderStatus, actorRole: string) {
    const restaurant = await requireRestaurant(slug);
    const order = await orderRepository.findById(restaurant.id, orderId);
    if (!order) throw new NotFoundError('Commande introuvable.', 'ORDER_NOT_FOUND');
    const table = await tableRepository.findByNumber(restaurant.id, order.tableNumber);
    if (!table) throw new NotFoundError('Table introuvable.', 'TABLE_NOT_FOUND');
    const updated = await prisma.$transaction(async (tx) => {
      // Même verrou que l'annulation : la décision porte sur le statut relu
      // dans la transaction, jamais sur celui chargé avant une action concurrente.
      await tableRepository.lockTable(tx, table.id);
      const current = await tx.qrestoOrder.findUniqueOrThrow({ where: { id: orderId } });
      if (!canRoleTransitionOrder(actorRole, current.status, status)) {
        throw new ConflictError('Transition de statut invalide.', 'INVALID_ORDER_TRANSITION');
      }
      const changed = await tx.qrestoOrder.updateMany({
        where: { id: orderId, restaurantId: restaurant.id, status: current.status },
        data: { status },
      });
      if (changed.count !== 1) {
        throw new ConflictError('Transition de statut invalide.', 'INVALID_ORDER_TRANSITION');
      }
      return tx.qrestoOrder.findUniqueOrThrow({ where: { id: orderId } });
    });
    emit('order.updated', restaurant.id, slug, { orderId, status, tableNumber: order.tableNumber });
    return updated;
  }

  async cancelOrder(slug: string, orderId: string, reason?: string) {
    const restaurant = await requireRestaurant(slug);
    const order = await orderRepository.findById(restaurant.id, orderId);
    if (!order) throw new NotFoundError('Commande introuvable.', 'ORDER_NOT_FOUND');
    const table = await tableRepository.findByNumber(restaurant.id, order.tableNumber);
    if (!table) throw new NotFoundError('Table introuvable.', 'TABLE_NOT_FOUND');

    // Même verrou et mêmes vérifications que createOrder : annuler pendant
    // qu'un paiement encaisse le montant initial ferait disparaître une
    // tournée de la note sans jamais faire dériver ce qui a été payé, mais en
    // la rendant invisible/incohérente avec le reçu — et une annulation
    // concurrente ne doit jamais aboutir après un encaissement déjà acté.
    const updated = await prisma.$transaction(async (tx) => {
      await tableRepository.lockTable(tx, table.id);
      const session = await tx.qrestoTableSession.findUnique({ where: { id: order.sessionId } });
      if (!session || session.status === 'paid' || session.closedAt) {
        throw new ConflictError('Impossible d\'annuler une commande sur une table déjà payée.', 'SESSION_CLOSED');
      }
      const pendingAttempt = await paymentRepository.findPendingAttemptBySession(order.sessionId, tx);
      if (pendingAttempt) {
        throw new ConflictError(
          'Un paiement est en cours sur cette table : patientez avant d\'annuler une commande.',
          'PAYMENT_ATTEMPT_IN_PROGRESS'
        );
      }
      const currentOrder = await tx.qrestoOrder.findUniqueOrThrow({ where: { id: orderId } });
      if (!canCancelOrder(currentOrder.status, session.status)) {
        throw new ConflictError('Cette commande ne peut plus être annulée.', 'ORDER_NOT_CANCELLABLE');
      }
      return tx.qrestoOrder.update({
        where: { id: orderId },
        data: { status: 'cancelled', cancellationReason: reason },
      });
    });

    emit('order.updated', restaurant.id, slug, { orderId, status: 'cancelled', tableNumber: order.tableNumber });
    return updated;
  }
}

export default new QrestoOrderService();
