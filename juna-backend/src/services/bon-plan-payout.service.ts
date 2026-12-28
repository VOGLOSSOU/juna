import prisma from '@/config/database';
import { enqueueBonPlanPayout } from './bon-plan-event.service';
import { BonPlanOrderStatus, BonPlanPayout, BonPlanPayoutMode, Prisma, PayoutStatus } from '@prisma/client';
import feexPayService, {
  callbackValue,
  normalizePaymentPhone,
  FeexPayRequestError,
  sanitizeMotif,
  PayoutStatusResponse,
} from './feexpay.service';
import { ValidationError, ConflictError, NotFoundError } from '@/utils/errors.util';

const PENDING_STATUSES: PayoutStatus[] = ['PENDING', 'PROCESSING'];
const isPending = (status: PayoutStatus) => PENDING_STATUSES.includes(status);
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
// Never log a raw error: an AxiosError carries the request config, including the
// Authorization header with the FeexPay merchant token.
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : 'unknown error');

function isUnsentLot(payout: BonPlanPayout) {
  return payout.status === 'PENDING' && !payout.reference && !payout.gatewayResponse && !payout.needsReview;
}
function canTriggerLot(payout: BonPlanPayout) {
  return isUnsentLot(payout) || (payout.status === 'FAILED' && !payout.reference && payout.reviewReason === 'PAYOUT_REJECTED');
}
function canConfirmManualLot(payout: BonPlanPayout) {
  return isUnsentLot(payout) || (payout.status === 'FAILED' && !payout.reference);
}

// Jamais de date du jour courant uniquement : une commande reçue il y a des
// semaines et jamais réglée reste due. payoutOrder: null exclut toute
// commande déjà affectée à un lot — y compris un lot resté en échec, qui ne
// redevient jamais librement payable ailleurs : seul ce même lot peut être
// retenté. Table dédiée (bon_plan_payout_orders), jamais mélangée avec les
// lots Juna (§8 "Aucun mélange implicite avec les soldes Juna").
const dueOrderWhere = (providerId: string): Prisma.BonPlanOrderWhereInput => ({
  providerId,
  status: BonPlanOrderStatus.COMPLETED,
  payoutBlockedAt: null,
  payoutOrder: null,
});

export class BonPlanPayoutService {
  private reconciling = false;

  // Aperçu admin avant constitution du lot — jamais le total qui sera
  // réellement envoyé, recalculé depuis la base à la création du lot.
  async listDue(providerId: string) {
    const provider = await prisma.provider.findUnique({ where: { id: providerId } });
    if (!provider) throw new NotFoundError('Restaurant introuvable', 'PROVIDER_NOT_FOUND');
    const orders = await prisma.bonPlanOrder.findMany({
      where: dueOrderWhere(providerId),
      orderBy: { receivedConfirmedAt: 'asc' },
      select: { id: true, orderNumber: true, netAmount: true, receivedConfirmedAt: true },
    });
    const total = orders.reduce((sum, o) => sum + Math.round(o.netAmount), 0);
    return {
      providerId,
      providerConfigured: !!(provider.payoutPhoneNumber && provider.payoutNetwork),
      orders,
      total,
      count: orders.length,
    };
  }

  // Sous verrou, recalculé depuis la base — jamais depuis un total/une liste
  // fournie par le frontend. Une commande ne peut appartenir qu'à un seul lot
  // (contrainte unique sur BonPlanPayoutOrder.orderId).
  async createLot(providerId: string) {
    return prisma.$transaction(async (tx) => {
      const provider = await tx.provider.findUnique({ where: { id: providerId } });
      if (!provider) throw new NotFoundError('Restaurant introuvable', 'PROVIDER_NOT_FOUND');
      const candidates = await tx.bonPlanOrder.findMany({ where: dueOrderWhere(providerId), select: { id: true } });
      if (!candidates.length) throw new ValidationError('Aucune commande éligible pour ce restaurant.', 'BON_PLAN_PAYOUT_LOT_EMPTY');
      const ids = candidates.map((c) => c.id);
      await tx.$queryRaw`SELECT id FROM bon_plan_orders WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`;
      const locked = await tx.bonPlanOrder.findMany({
        where: { id: { in: ids }, status: BonPlanOrderStatus.COMPLETED, payoutBlockedAt: null, payoutOrder: null },
      });
      if (!locked.length) throw new ValidationError('Plus aucune commande éligible pour ce restaurant.', 'BON_PLAN_PAYOUT_LOT_EMPTY');
      const total = locked.reduce((sum, o) => sum + Math.round(o.netAmount), 0);
      const payout = await tx.bonPlanPayout.create({
        data: {
          providerId,
          amount: total,
          status: 'PENDING',
          mode: BonPlanPayoutMode.MANUAL,
          phoneNumber: provider.payoutPhoneNumber,
          network: provider.payoutNetwork,
        },
      });
      await tx.bonPlanPayoutOrder.createMany({
        data: locked.map((o) => ({ payoutId: payout.id, orderId: o.id, amount: Math.round(o.netAmount) })),
      });
      return tx.bonPlanPayout.findUniqueOrThrow({ where: { id: payout.id }, include: { payoutOrders: true } });
    });
  }

  async listLots(opts: { providerId?: string; page?: number; limit?: number } = {}) {
    const page = Math.max(1, opts.page ?? 1);
    const limit = Math.min(50, Math.max(1, opts.limit ?? 20));
    const where: Prisma.BonPlanPayoutWhereInput = opts.providerId ? { providerId: opts.providerId } : {};
    const [items, total] = await Promise.all([
      prisma.bonPlanPayout.findMany({
        where,
        include: { provider: { select: { businessName: true } }, payoutOrders: true },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.bonPlanPayout.count({ where }),
    ]);
    return { items, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
  }

  async getLotById(id: string) {
    const payout = await prisma.bonPlanPayout.findUnique({
      where: { id },
      include: { provider: true, payoutOrders: { include: { order: true } } },
    });
    if (!payout) throw new NotFoundError('Lot introuvable', 'BON_PLAN_PAYOUT_LOT_NOT_FOUND');
    return payout;
  }

  private async assertLotStillEligible(tx: Prisma.TransactionClient, orderIds: string[]) {
    if (!orderIds.length) throw new ValidationError('Ce lot ne contient aucune commande.', 'BON_PLAN_PAYOUT_LOT_EMPTY');
    await tx.$queryRaw`SELECT id FROM bon_plan_orders WHERE id = ANY(${orderIds}::uuid[]) ORDER BY id FOR UPDATE`;
    const stillEligible = await tx.bonPlanOrder.count({
      where: { id: { in: orderIds }, status: BonPlanOrderStatus.COMPLETED, payoutBlockedAt: null },
    });
    if (stillEligible !== orderIds.length) {
      throw new ConflictError(
        'Au moins une commande de ce lot nécessite une vérification avant cette action.',
        'BON_PLAN_PAYOUT_LOT_NEEDS_REVIEW'
      );
    }
  }

  // Same lock order as claims: orders first, then payout. Reread after
  // waiting, so a manual settlement cannot overwrite an in-flight transfer.
  private async lockLot(tx: Prisma.TransactionClient, id: string) {
    const initial = await tx.bonPlanPayout.findUnique({ where: { id }, include: { payoutOrders: true } });
    if (!initial) throw new NotFoundError('Lot introuvable', 'BON_PLAN_PAYOUT_LOT_NOT_FOUND');
    const ids = initial.payoutOrders.map((po) => po.orderId);
    if (ids.length) await tx.$queryRaw`SELECT id FROM bon_plan_orders WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM bon_plan_payouts WHERE id = ${id}::uuid FOR UPDATE`;
    return tx.bonPlanPayout.findUniqueOrThrow({ where: { id }, include: { payoutOrders: true } });
  }

  async triggerLot(id: string, adminActorId: string) {
    const claimed = await prisma.$transaction(async (tx) => {
      const payout = await this.lockLot(tx, id);
      if (!canTriggerLot(payout)) {
        throw new ValidationError(
          'Une tentative est déjà payée, en cours ou incertaine. Aucun nouveau virement ne sera envoyé.',
          'PAYOUT_ALREADY_ATTEMPTED'
        );
      }
      await this.assertLotStillEligible(tx, payout.payoutOrders.map((po) => po.orderId));
      if (!payout.phoneNumber || !payout.network) {
        throw new ValidationError("Le prestataire n'a pas configuré de numéro de réception.", 'PROVIDER_PAYOUT_NOT_CONFIGURED');
      }
      return tx.bonPlanPayout.update({
        where: { id },
        data: {
          mode: BonPlanPayoutMode.TRIGGERED,
          status: 'PENDING',
          adminActorId,
          needsReview: false,
          reviewReason: null,
          gatewayResponse: Prisma.DbNull,
        },
      });
    });
    await this.attemptLotPayout(claimed.id);
  }

  async confirmManualLot(id: string, adminActorId: string, data: { amount?: number; reference: string; note?: string }) {
    return prisma.$transaction(async (tx) => {
      const payout = await this.lockLot(tx, id);
      if (!canConfirmManualLot(payout)) {
        throw new ValidationError(
          'Un versement est déjà payé, en cours ou incertain. Vérifiez sa situation avant toute confirmation manuelle.',
          'PAYOUT_ATTEMPT_IN_PROGRESS'
        );
      }
      await this.assertLotStillEligible(tx, payout.payoutOrders.map((po) => po.orderId));
      const expectedAmount = payout.payoutOrders.reduce((sum, item) => sum + item.amount, 0);
      const finalAmount = data.amount ?? expectedAmount;
      if (finalAmount !== expectedAmount || payout.amount !== expectedAmount) {
        throw new ValidationError('Le montant doit correspondre au total intégral du lot.', 'BON_PLAN_PAYOUT_AMOUNT_MISMATCH');
      }
      if (!Number.isSafeInteger(finalAmount) || finalAmount <= 0) {
        throw new ValidationError('Précisez un montant entier strictement positif réellement versé.', 'INVALID_PAYOUT_AMOUNT');
      }
      const settled = await tx.bonPlanPayout.update({
        where: { id },
        data: {
          status: 'SUCCESS',
          mode: BonPlanPayoutMode.MANUAL,
          amount: finalAmount,
          paidAt: new Date(),
          needsReview: false,
          reviewReason: null,
          manualReference: data.reference,
          manualNote: data.note ?? null,
          adminActorId,
        },
      });
      await enqueueBonPlanPayout(tx, id);
      return settled;
    });
  }

  // Idempotent et sûr en cas d'appels concurrents (déclenchement admin + un
  // passage du cron sur la même ligne) : seule l'exécution qui réclame
  // atomiquement le lot appelle réellement FeexPay.
  private async attemptLotPayout(payoutId: string) {
    const claimed = await prisma.$transaction(async (tx) => {
      const intent = await this.lockLot(tx, payoutId);
      if (intent.mode !== BonPlanPayoutMode.TRIGGERED) return { count: 0 };
      const orderIds = intent.payoutOrders.map((po) => po.orderId);
      if (!isUnsentLot(intent)) return { count: 0 };
      await this.assertLotStillEligible(tx, orderIds);
      return tx.bonPlanPayout.updateMany({
        where: { id: payoutId, status: 'PENDING', mode: BonPlanPayoutMode.TRIGGERED, reference: null, gatewayResponse: { equals: Prisma.DbNull } },
        data: { status: 'PROCESSING', attemptStartedAt: new Date() },
      });
    });
    if (claimed.count === 0) return;

    const payout = await prisma.bonPlanPayout.findUniqueOrThrow({ where: { id: payoutId } });
    if (!payout.phoneNumber || !payout.network) return;

    try {
      const initiation = await feexPayService.initiatePayout(payout.network, {
        phoneNumber: payout.phoneNumber,
        amount: payout.amount,
        motif: sanitizeMotif(`Lot Bon plan ${payout.id.slice(0, 8)}`),
        callback_info: payout.id,
      });
      await this.bindReference(payout.id, initiation.reference, initiation);
      try {
        const verified = await feexPayService.getPayoutStatus(initiation.reference);
        await this.applyVerified(payout.id, verified, initiation.reference);
      } catch (error) {
        console.warn('[BonPlanPayout] Verification deferred for lot %s: %s', payout.id, errorMessage(error));
      }
    } catch (error) {
      if (error instanceof FeexPayRequestError && error.definitelyRejected) {
        await prisma.bonPlanPayout.updateMany({
          where: { id: payout.id, status: 'PROCESSING', reference: null },
          data: {
            status: 'FAILED',
            needsReview: true,
            reviewReason: 'PAYOUT_REJECTED',
            gatewayResponse: error.details ? json(error.details) : undefined,
          },
        });
      }
      // Échec ambigu (timeout/5xx) : reste en PROCESSING sans référence, jamais
      // un nouvel appel à initiatePayout (risque de double virement).
    }
  }

  private async bindReference(payoutId: string, reference: string, response: unknown) {
    await prisma.bonPlanPayout.updateMany({
      where: { id: payoutId, status: 'PROCESSING', reference: null },
      data: { reference, gatewayResponse: json(response) },
    });
  }

  private async applyVerified(payoutId: string, remote: PayoutStatusResponse, expectedReference: string) {
    const payout = await prisma.bonPlanPayout.findUniqueOrThrow({ where: { id: payoutId } });
    if (!isPending(payout.status)) return;

    const finalStatus: PayoutStatus | null =
      remote.status === 'SUCCESSFUL' ? 'SUCCESS' : remote.status === 'FAILED' ? 'FAILED' : null;
    let reviewReason: string | null = null;
    if (remote.reference !== expectedReference || (payout.reference && remote.reference !== payout.reference)) {
      reviewReason = 'GATEWAY_DATA_MISMATCH';
    } else if (
      (finalStatus && remote.amount === undefined) ||
      (remote.amount !== undefined && (!Number.isSafeInteger(remote.amount) || remote.amount !== Math.round(payout.amount)))
    ) {
      reviewReason = 'AMOUNT_MISMATCH';
    } else {
      const phone = remote.phoneNumber ?? remote.phone_number;
      if (finalStatus && !phone) reviewReason = 'RECIPIENT_MISMATCH';
      else if (phone) {
        try {
          if (!payout.phoneNumber || normalizePaymentPhone(phone) !== normalizePaymentPhone(payout.phoneNumber)) {
            reviewReason = 'RECIPIENT_MISMATCH';
          }
        } catch {
          reviewReason = 'RECIPIENT_MISMATCH';
        }
      }
      if (
        remote.callback_info !== undefined &&
        remote.callback_info !== null &&
        remote.callback_info !== '' &&
        callbackValue(remote.callback_info) !== payoutId
      ) {
        reviewReason = 'CALLBACK_MISMATCH';
      }
    }
    if (reviewReason) {
      await prisma.bonPlanPayout.updateMany({
        where: { id: payoutId, status: { in: PENDING_STATUSES } },
        data: { needsReview: true, reviewReason, lastCheckedAt: new Date(), gatewayResponse: json(remote) },
      });
      return;
    }
    if (!finalStatus) {
      await prisma.bonPlanPayout.updateMany({
        where: { id: payoutId, status: { in: PENDING_STATUSES } },
        data: { lastCheckedAt: new Date() },
      });
      return;
    }
    await prisma.$transaction(async (tx) => {
      const changed = await tx.bonPlanPayout.updateMany({
        where: { id: payoutId, status: { in: PENDING_STATUSES }, reference: expectedReference },
        data: {
          reference: remote.reference,
          gatewayResponse: json(remote),
          lastCheckedAt: new Date(),
          needsReview: finalStatus === 'FAILED',
          reviewReason: finalStatus === 'FAILED' ? 'PAYOUT_REJECTED' : null,
          status: finalStatus,
          ...(finalStatus === 'SUCCESS' ? { paidAt: new Date() } : {}),
        },
      });
      if (changed.count === 1 && finalStatus === 'SUCCESS') await enqueueBonPlanPayout(tx, payoutId);
    });
  }

  private async synchronizeLot(payoutId: string) {
    const payout = await prisma.bonPlanPayout.findUniqueOrThrow({ where: { id: payoutId } });
    if (!isPending(payout.status)) return;
    if (payout.mode !== BonPlanPayoutMode.TRIGGERED) return;

    if (payout.status === 'PENDING' && !payout.reference && !payout.gatewayResponse) {
      await this.attemptLotPayout(payoutId);
      return;
    }

    await prisma.bonPlanPayout.update({ where: { id: payoutId }, data: { lastCheckedAt: new Date() } });

    let reference = payout.reference;
    if (!reference) {
      if (!payout.attemptStartedAt) {
        await prisma.bonPlanPayout.updateMany({
          where: { id: payoutId, status: 'PROCESSING', reference: null },
          data: { needsReview: true, reviewReason: 'INITIATION_TIME_UNKNOWN' },
        });
        return;
      }
      try {
        reference = await feexPayService.findPayoutReference(payout.id, payout.attemptStartedAt);
      } catch (error) {
        console.warn('[BonPlanPayout] History lookup failed for lot %s: %s', payoutId, errorMessage(error));
        return;
      }
    }
    if (!reference) {
      if (Date.now() - (payout.attemptStartedAt?.getTime() ?? Date.now()) > 10 * 60000) {
        await prisma.bonPlanPayout.update({
          where: { id: payoutId },
          data: { needsReview: true, reviewReason: 'INITIATION_OUTCOME_UNKNOWN' },
        });
      }
      return;
    }

    let remote: PayoutStatusResponse;
    try {
      remote = await feexPayService.getPayoutStatus(reference);
    } catch (error) {
      console.warn('[BonPlanPayout] Status check failed for lot %s: %s', payoutId, errorMessage(error));
      return;
    }
    if (remote.reference === reference && !payout.reference) await this.bindReference(payoutId, reference, remote);
    await this.applyVerified(payoutId, remote, reference);
  }

  // Ne vérifie que les versements déjà initiés par un admin ; ne constitue et
  // n'envoie jamais spontanément un nouveau lot Bons plans.
  async reconcilePendingLots(limit = 50) {
    if (this.reconciling) return;
    this.reconciling = true;
    try {
      const payouts = await prisma.bonPlanPayout.findMany({
        where: {
          mode: BonPlanPayoutMode.TRIGGERED,
          status: { in: PENDING_STATUSES },
          createdAt: { lte: new Date(Date.now() - 60000) },
          OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lte: new Date(Date.now() - 60000) } }],
        },
        orderBy: [{ lastCheckedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
        take: limit,
      });
      for (let i = 0; i < payouts.length; i += 5) {
        await Promise.all(
          payouts.slice(i, i + 5).map((payout) =>
            this.synchronizeLot(payout.id).catch((error) =>
              console.warn('[BonPlanPayout] Reconciliation deferred for lot %s: %s', payout.id, errorMessage(error))
            )
          )
        );
      }
    } finally {
      this.reconciling = false;
    }
  }
}

export default new BonPlanPayoutService();
