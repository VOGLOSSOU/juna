import { Prisma } from '@prisma/client';
import { ConflictError } from './errors.util';

// Restitue exactement le mouvement RESERVED réel d'une commande Juna, jamais
// un crédit ajouté arbitrairement ni un débit repris une deuxième fois : la
// contrainte unique (orderId, type) sur JunaCreditMovement fait échouer tout
// second appel pour la même commande. Appeler sous le verrou de la commande.
export async function restoreReservedCreditsOnce(
  tx: Prisma.TransactionClient,
  order: { id: string; junaPurchaseId: string | null }
) {
  if (!order.junaPurchaseId) return;
  const reservation = await tx.junaCreditMovement.findUnique({
    where: { orderId_type: { orderId: order.id, type: 'RESERVED' } },
  });
  if (!reservation || reservation.purchaseId !== order.junaPurchaseId || reservation.quantity <= 0) {
    throw new ConflictError('La réservation de crédits doit être vérifiée.', 'JUNA_CREDIT_RESERVATION_MISSING');
  }
  await tx.junaCreditMovement.create({
    data: { purchaseId: order.junaPurchaseId, orderId: order.id, type: 'RESTORED', quantity: reservation.quantity },
  });
  await tx.junaPurchase.update({
    where: { id: order.junaPurchaseId },
    data: { mealsRemaining: { increment: reservation.quantity } },
  });
}
