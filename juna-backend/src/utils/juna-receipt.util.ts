import { enqueueJunaReceipt } from '@/services/juna-event.service';
import { Order, Prisma } from '@prisma/client';
import { ConflictError } from './errors.util';

/** Caller must hold the order lock, check authorization and blocking claims. */
export async function completeJunaReceipt(
  tx: Prisma.TransactionClient,
  order: Order,
  source: 'CLIENT' | 'AUTOMATIC' | 'SUPPORT'
) {
  if (order.receivedConfirmedAt && order.status === 'COMPLETED') return order;
  if (!order.junaPurchaseId || order.status !== 'ACCEPTED') {
    throw new ConflictError('Cette commande ne peut pas être confirmée reçue.', 'JUNA_ORDER_NOT_ACCEPTED');
  }
  const now = new Date();
  const completed = await tx.order.update({ where: { id: order.id }, data: {
    status: 'COMPLETED', completedAt: now, receivedConfirmedAt: now,
    receivedConfirmedBy: source, junaPayoutBlockedAt: null,
  } });
  await enqueueJunaReceipt(tx, order.id);
  return completed;
}
