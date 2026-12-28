import { Prisma } from '@prisma/client';
import { enqueue } from './juna-event.service';
import { paymentEmailRecipient } from './payment-email.service';

// Réutilise la file durable existante (JunaEmailDelivery/Notification, voir
// juna-event.service.ts) plutôt que d'en créer une nouvelle à vide — voir
// docs/les-bons-plans.md Phase C "Réutiliser une file durable et la cadence
// existante adaptée, sans nouveaux logs à vide".

export async function enqueueBonPlanOrder(tx: Prisma.TransactionClient, orderId: string) {
  const order = await tx.bonPlanOrder.findUniqueOrThrow({
    where: { id: orderId },
    include: { user: true, provider: { include: { user: true } } },
  });
  if (order.status !== 'PAID') throw new Error('Bon plan order not confirmed');
  const mainLine = await tx.bonPlanOrderLine.findFirst({ where: { orderId, role: 'MAIN' } });
  const clientMessage = `Commande ${order.orderNumber} confirmée : ${mainLine?.mealNameSnapshot ?? ''} chez ${order.provider.businessName}. Montant payé : ${order.totalAmount} FCFA. En attente de l'acceptation du restaurant.`;
  const providerMessage = `Nouvelle commande Bon plan ${order.orderNumber} : ${mainLine?.mealNameSnapshot ?? ''}. Montant qui vous revient : ${order.netAmount} FCFA. Acceptez-la ou refusez-la depuis votre espace.`;
  await enqueue(
    tx,
    `BON_PLAN_ORDER:${orderId}`,
    'Commande Bon plan confirmée',
    clientMessage,
    [
      { userId: order.userId, email: order.user.email },
      { userId: order.provider.userId, email: order.provider.user.email, message: providerMessage },
      { email: paymentEmailRecipient(), message: `${clientMessage} ${providerMessage}` },
    ],
    { kind: 'BON_PLAN_ORDER', orderId }
  );
}

export async function enqueueBonPlanRefusal(tx: Prisma.TransactionClient, orderId: string) {
  const order = await tx.bonPlanOrder.findUniqueOrThrow({ where: { id: orderId }, include: { user: true, provider: true } });
  if (order.status !== 'REFUND_PENDING') throw new Error('Bon plan order not refused');
  const message = `Commande ${order.orderNumber} refusée par ${order.provider.businessName}. Un remboursement est en cours de traitement par notre support.`;
  await enqueue(
    tx,
    `BON_PLAN_REFUSAL:${orderId}`,
    'Commande Bon plan refusée',
    message,
    [{ userId: order.userId, email: order.user.email }, { email: paymentEmailRecipient() }],
    { kind: 'BON_PLAN_REFUSAL', orderId }
  );
}

export async function enqueueBonPlanReceipt(tx: Prisma.TransactionClient, orderId: string) {
  const order = await tx.bonPlanOrder.findUniqueOrThrow({
    where: { id: orderId },
    include: { user: true, provider: { include: { user: true } } },
  });
  if (order.status !== 'COMPLETED' || !order.receivedConfirmedAt) throw new Error('Bon plan receipt not confirmed');
  const source = { CLIENT: 'par le client', SUPPORT: 'par le support' };
  const receiptMessage = `Commande ${order.orderNumber} : réception confirmée ${source[order.receivedConfirmedBy as keyof typeof source] ?? 'par le système'}.`;
  const settlementMessage = `${receiptMessage} Montant dû au restaurant : ${order.netAmount} FCFA. Éligible à un lot de règlement, sous réserve d'aucune réclamation bloquante. Aucun versement n'est confirmé par ce message.`;
  await enqueue(
    tx,
    `BON_PLAN_RECEIPT:${orderId}`,
    'Réception confirmée',
    receiptMessage,
    [
      { userId: order.userId, email: order.user.email },
      { userId: order.provider.userId, email: order.provider.user.email, message: settlementMessage },
      { email: paymentEmailRecipient(), message: settlementMessage },
    ],
    { kind: 'BON_PLAN_RECEIPT', orderId }
  );
}

export async function enqueueBonPlanRefund(tx: Prisma.TransactionClient, refundId: string) {
  const refund = await tx.bonPlanRefund.findUniqueOrThrow({
    where: { id: refundId },
    include: { order: { include: { user: true } } },
  });
  if (refund.status !== 'CONFIRMED') throw new Error('Bon plan refund not confirmed');
  const message = `Commande ${refund.order.orderNumber} : remboursement de ${refund.amount} FCFA confirmé. Référence : ${refund.reference ?? ''}.`;
  await enqueue(
    tx,
    `BON_PLAN_REFUND:${refundId}`,
    'Remboursement confirmé',
    message,
    [{ userId: refund.order.userId, email: refund.order.user.email }, { email: paymentEmailRecipient() }],
    { kind: 'BON_PLAN_REFUND', refundId }
  );
}

export async function enqueueBonPlanPayout(tx: Prisma.TransactionClient, payoutId: string) {
  const payout = await tx.bonPlanPayout.findUniqueOrThrow({
    where: { id: payoutId },
    include: { provider: { include: { user: true } }, payoutOrders: { include: { order: true } } },
  });
  if (payout.status !== 'SUCCESS') throw new Error('Bon plan lot not settled');
  const mode = payout.mode === 'MANUAL' ? 'Manuel - versement externe déclaré par un administrateur' : 'Déclenché par un administrateur - confirmé par FeexPay';
  const message = `Restaurant : ${payout.provider.businessName}. Lot ${payout.id}. Montant : ${payout.amount} FCFA. Mode : ${mode}. Référence : ${payout.manualReference ?? payout.reference ?? ''}. Commandes : ${payout.payoutOrders.map((item) => `${item.order.orderNumber} (${item.amount} FCFA)`).join(', ')}.`;
  await enqueue(
    tx,
    `BON_PLAN_PAYOUT:${payout.id}`,
    'Règlement Bon plan confirmé',
    message,
    [{ userId: payout.provider.userId, email: payout.provider.user.email }, { email: paymentEmailRecipient() }],
    { kind: 'BON_PLAN_PAYOUT', payoutId: payout.id }
  );
}
