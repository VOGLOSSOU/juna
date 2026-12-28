import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import prisma from '@/config/database';
import { paymentEmailRecipient, paymentEmailsEnabled } from './payment-email.service';
import { sendJunaEventEmail } from './email.service';

// All enqueue operations run inside the transaction committing the business event.
// Separate deliveries prevent an admin retry from resending a customer's email.
// Exported for reuse by other domains sharing the same durable queue (ex.
// Bons plans) — see docs/les-bons-plans.md Phase C "Réutiliser une file
// durable et la cadence existante".
export async function enqueue(tx: Prisma.TransactionClient, key: string, title: string, message: string,
  recipients: { email: string; userId?: string; message?: string }[], data: Record<string, string>) {
  for (const recipient of recipients) {
    const eventKey = `${key}:${recipient.userId ?? 'admin'}`;
    const recipientMessage = recipient.message ?? message;
    await tx.junaEmailDelivery.upsert({ where: { eventKey },
      create: { eventKey, email: recipient.email, title, message: recipientMessage }, update: {} });
    if (recipient.userId) await tx.notification.upsert({ where: { eventKey }, update: {}, create: {
      eventKey, userId: recipient.userId, type: 'SYSTEM', title, message: recipientMessage, data,
    } });
  }
}

export async function enqueueJunaPurchase(tx: Prisma.TransactionClient, checkoutId: string) {
  const checkout = await tx.junaCheckout.findUniqueOrThrow({ where: { id: checkoutId }, include: { user: true, purchase: true } });
  if (!checkout.purchase || checkout.status !== 'SUCCESS') throw new Error('Juna purchase not confirmed');
  const purchase = checkout.purchase;
  await enqueue(tx, `JUNA_PURCHASE:${checkoutId}`, 'Votre Juna est disponible',
    `Pass : ${checkout.offerNameSnapshot}. Paiement confirmé : ${checkout.amount} FCFA. ${purchase.mealsTotal} crédits. Valable jusqu’au ${purchase.expiresAt.toLocaleString('fr-FR', { timeZone: 'Africa/Porto-Novo' })}. Référence achat : ${checkoutId}.`,
    [{ userId: checkout.userId, email: checkout.user.email }, { email: paymentEmailRecipient() }],
    { kind: 'JUNA_PURCHASE', purchaseId: purchase.id, checkoutId });
}

export async function enqueueJunaReceipt(tx: Prisma.TransactionClient, orderId: string) {
  const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { user: true } });
  if (order.status !== 'COMPLETED' || !order.receivedConfirmedAt || !order.junaProviderIdSnapshot) throw new Error('Juna receipt not confirmed');
  const provider = await tx.provider.findUniqueOrThrow({ where: { id: order.junaProviderIdSnapshot }, include: { user: true } });
  const source = { CLIENT: 'par le client', AUTOMATIC: 'automatiquement après le délai prévu', SUPPORT: 'par le support' };
  const receiptMessage = `Commande ${order.orderNumber} : ${order.mealNameSnapshot}, restaurant ${order.junaProviderNameSnapshot}. Réception confirmée ${source[order.receivedConfirmedBy as keyof typeof source] ?? 'par le système'}.`;
  const settlementMessage = `${receiptMessage} Montant dû au restaurant : ${order.providerAmount} FCFA. La commande est éligible à un lot de règlement, sous réserve d’aucune réclamation bloquante. Aucun versement n’est confirmé par ce message.`;
  await enqueue(tx, `JUNA_RECEIPT:${order.id}`, 'Réception du repas confirmée', receiptMessage,
    [{ userId: order.userId, email: order.user.email },
      { userId: provider.userId, email: provider.user.email, message: settlementMessage },
      { email: paymentEmailRecipient(), message: settlementMessage }],
    { kind: 'JUNA_RECEIPT', orderId });
}

export async function enqueueJunaPayout(tx: Prisma.TransactionClient, payoutId: string) {
  const payout = await tx.payout.findUniqueOrThrow({ where: { id: payoutId }, include: {
    provider: { include: { user: true } }, payoutOrders: { include: { order: true } },
  } });
  if (payout.orderId || payout.status !== 'SUCCESS') throw new Error('Juna lot not settled');
  const mode = payout.mode === 'MANUAL' ? 'Manuel - versement externe déclaré par un administrateur' : 'Déclenché par un administrateur - confirmé par FeexPay';
  await enqueue(tx, `JUNA_PAYOUT:${payout.id}`, 'Règlement Juna confirmé',
    `Restaurant : ${payout.provider.businessName}. Lot ${payout.id}. Montant : ${payout.amount} FCFA. Mode : ${mode}. Référence : ${payout.manualReference ?? payout.reference ?? ''}. Commandes : ${payout.payoutOrders.map(item => `${item.order.orderNumber} (${item.amount} FCFA)`).join(', ')}.`,
    [{ userId: payout.provider.userId, email: payout.provider.user.email }, { email: paymentEmailRecipient() }],
    { kind: 'JUNA_PAYOUT', payoutId });
}

export class JunaEventService {
  private running = false;
  async deliver(id: string) {
    if (!paymentEmailsEnabled()) return false;
    const claimToken = randomUUID();
    const claimed = await prisma.junaEmailDelivery.updateMany({ where: { id, sentAt: null,
      OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: new Date() } }] },
      data: { claimToken, nextAttemptAt: new Date(Date.now() + 5 * 60000) } });
    if (claimed.count !== 1) return false;
    try {
      const event = await prisma.junaEmailDelivery.findUniqueOrThrow({ where: { id } });
      await sendJunaEventEmail(event.email, event);
      await prisma.junaEmailDelivery.updateMany({ where: { id, claimToken }, data: { sentAt: new Date(), claimToken: null, nextAttemptAt: null } });
      return true;
    } catch {
      await prisma.junaEmailDelivery.updateMany({ where: { id, claimToken }, data: { claimToken: null } });
      console.warn('[Juna email] Delivery deferred for event %s', id);
      return false;
    }
  }
  async processPending(limit = 20) {
    if (this.running || !paymentEmailsEnabled()) return;
    this.running = true;
    try {
      const pending = await prisma.junaEmailDelivery.findMany({ where: { sentAt: null,
        OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: new Date() } }] }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: limit });
      for (const event of pending) await this.deliver(event.id);
    } finally { this.running = false; }
  }
}
export default new JunaEventService();
