import { randomUUID } from 'crypto';
import { PaymentStatus, Prisma } from '@prisma/client';
import prisma from '@/config/database';
import feexPayService, {
  callbackValue,
  DepositStatusResponse,
  FeexPayRequestError,
  normalizePaymentPhone,
  resolveNetwork,
} from './feexpay.service';
import { resolvePaymentMethod } from './payment.service';
import bonPlanCheckoutService, { lockBonPlanCheckout } from './bon-plan-checkout.service';
import bonPlanOrderRepository from '@/repositories/bon-plan-order.repository';
import { enqueueBonPlanOrder } from './bon-plan-event.service';
import { ForbiddenError, ConflictError, NotFoundError, ValidationError } from '@/utils/errors.util';
import type { FeexPayWebhook } from '@/validators/payment.validator';
import type { CreateBonPlanCheckoutDTO } from '@/validators/bon-plan.validator';
import type { ResolvedBonPlanLine } from '@/utils/bon-plan-pricing.util';

const pendingStatuses: PaymentStatus[] = [PaymentStatus.PENDING, PaymentStatus.PROCESSING];
const isPending = (status: PaymentStatus) => pendingStatuses.includes(status);
const json = (value: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

export class BonPlanPurchaseService {
  private reconciling = false;

  private async reserve(userId: string, checkoutId: string, phoneNumber: string, provider: string) {
    return prisma.$transaction(async (tx) => {
      const checkout = await lockBonPlanCheckout(tx, checkoutId);
      if (checkout.userId !== userId) throw new ForbiddenError('Accès refusé', 'FORBIDDEN');
      if (checkout.status === PaymentStatus.SUCCESS) {
        const order = await tx.bonPlanOrder.findUnique({ where: { checkoutId } });
        return { checkout, order, fresh: false as const, alreadyIssued: true as const };
      }
      const existing = await tx.payment.findUnique({ where: { bonPlanCheckoutId: checkoutId } });
      if (existing && existing.status !== PaymentStatus.FAILED) {
        if (existing.gateway === 'FEEXPAY' && isPending(existing.status)) {
          const attempt = await tx.paymentAttempt.findFirst({
            where: { paymentId: existing.id, status: { in: pendingStatuses } },
          });
          if (attempt) return { payment: existing, attempt, checkout, fresh: false as const };
        }
        throw new ConflictError('Un paiement est déjà en cours ou nécessite un contrôle.', 'PAYMENT_ALREADY_PROCESSED');
      }
      if (
        existing &&
        (await tx.paymentAttempt.count({
          where: { paymentId: existing.id, OR: [{ status: { in: pendingStatuses } }, { needsReview: true }] },
        }))
      ) {
        throw new ConflictError('Ce paiement nécessite un contrôle avant une nouvelle tentative.', 'PAYMENT_REVIEW_REQUIRED');
      }
      const amount = checkout.totalAmount;
      if (!Number.isFinite(amount) || amount < 100 || amount > 2000000) {
        throw new ValidationError('Le montant doit être compris entre 100 et 2 000 000 FCFA.', 'INVALID_PAYMENT_AMOUNT');
      }
      const method = resolvePaymentMethod(provider);
      const paymentData = {
        amount,
        method,
        currency: 'XOF',
        status: PaymentStatus.PROCESSING,
        gateway: 'FEEXPAY',
        transactionId: null,
        paidAt: null,
        gatewayResponse: Prisma.DbNull,
      };
      const payment = existing
        ? await tx.payment.update({ where: { id: existing.id }, data: paymentData })
        : await tx.payment.create({ data: { ...paymentData, bonPlanCheckoutId: checkoutId, userId } });
      const id = randomUUID();
      const attempt = await tx.paymentAttempt.create({
        data: {
          id,
          paymentId: payment.id,
          callbackInfo: id,
          amount,
          method,
          phoneNumber,
          network: resolveNetwork(provider),
        },
      });
      return { payment, attempt, checkout, fresh: true as const };
    });
  }

  private async bindReference(attemptId: string, reference: string, response?: unknown) {
    const initial = await prisma.paymentAttempt.findUniqueOrThrow({ where: { id: attemptId }, include: { payment: true } });
    const checkoutId = initial.payment.bonPlanCheckoutId;
    if (!checkoutId || initial.payment.orderId || initial.payment.junaCheckoutId) {
      throw new Error('Expected a Bons plans checkout payment');
    }
    return prisma.$transaction(async (tx) => {
      await lockBonPlanCheckout(tx, checkoutId);
      const attempt = await tx.paymentAttempt.findUniqueOrThrow({ where: { id: attemptId } });
      if (attempt.reference && attempt.reference !== reference) {
        throw new ConflictError('La référence de paiement ne correspond pas.', 'PAYMENT_REFERENCE_MISMATCH');
      }
      await tx.paymentAttempt.update({
        where: { id: attemptId },
        data: { reference, ...(response && isPending(attempt.status) ? { gatewayResponse: json(response) } : {}) },
      });
      await tx.payment.updateMany({
        where: { id: attempt.paymentId, status: { in: pendingStatuses }, OR: [{ transactionId: null }, { transactionId: reference }] },
        data: { transactionId: reference },
      });
    });
  }

  // Émet la commande exactement une fois par checkout, sous le verrou du
  // checkout — un webhook/poll/réconciliation concurrent ne peut jamais
  // créer une seconde BonPlanOrder pour le même checkout.
  private async applyVerified(attemptId: string, remote: DepositStatusResponse) {
    const initial = await prisma.paymentAttempt.findUniqueOrThrow({ where: { id: attemptId }, include: { payment: true } });
    const checkoutId = initial.payment.bonPlanCheckoutId;
    if (!checkoutId || initial.payment.orderId || initial.payment.junaCheckoutId) {
      throw new Error('Expected a Bons plans checkout payment');
    }
    const result = await prisma.$transaction(async (tx) => {
      const checkout = await lockBonPlanCheckout(tx, checkoutId);
      const attempt = await tx.paymentAttempt.findUniqueOrThrow({ where: { id: attemptId } });
      const callback = callbackValue(remote.callback_info);
      const mismatch =
        (attempt.reference && remote.reference !== attempt.reference) ||
        remote.amount !== attempt.amount ||
        (callback !== null && callback !== attempt.callbackInfo);
      if (mismatch) {
        await tx.paymentAttempt.update({
          where: { id: attemptId },
          data: { needsReview: true, reviewReason: 'GATEWAY_DATA_MISMATCH', lastCheckedAt: new Date() },
        });
        return { mismatch: true as const };
      }
      if (attempt.status === PaymentStatus.SUCCESS) return {};
      if (attempt.status === PaymentStatus.FAILED) {
        if (remote.status === 'SUCCESSFUL') {
          await tx.paymentAttempt.update({
            where: { id: attemptId },
            data: { needsReview: true, reviewReason: 'LATE_SUCCESS_AFTER_FAILURE', gatewayResponse: json(remote) },
          });
        }
        return {};
      }
      const finalStatus =
        remote.status === 'SUCCESSFUL' ? PaymentStatus.SUCCESS : remote.status === 'FAILED' ? PaymentStatus.FAILED : null;
      await tx.paymentAttempt.update({
        where: { id: attemptId },
        data: {
          reference: remote.reference,
          gatewayResponse: json(remote),
          lastCheckedAt: new Date(),
          needsReview: false,
          reviewReason: null,
          ...(finalStatus ? { status: finalStatus } : {}),
        },
      });
      if (!finalStatus) return {};
      const changed = await tx.payment.updateMany({
        where: {
          id: attempt.paymentId,
          gateway: 'FEEXPAY',
          status: { in: pendingStatuses },
          OR: [{ transactionId: null }, { transactionId: remote.reference }],
        },
        data: {
          transactionId: remote.reference,
          status: finalStatus,
          gatewayResponse: json(remote),
          ...(finalStatus === PaymentStatus.SUCCESS ? { paidAt: new Date() } : {}),
        },
      });
      if (finalStatus !== PaymentStatus.SUCCESS || changed.count !== 1) return {};

      let order = await tx.bonPlanOrder.findUnique({ where: { checkoutId } });
      if (!order) {
        const orderNumber = await bonPlanOrderRepository.getNextOrderNumber(tx);
        const lines = checkout.linesSnapshot as unknown as ResolvedBonPlanLine[];
        order = await tx.bonPlanOrder.create({
          data: {
            orderNumber,
            userId: checkout.userId,
            providerId: checkout.providerId,
            checkoutId,
            totalAmount: checkout.totalAmount,
            commissionAmount: checkout.commissionAmount,
            netAmount: checkout.netAmount,
            deliveryMethod: checkout.deliveryMethod,
            deliveryAddress: checkout.deliveryAddress,
            deliveryCity: checkout.deliveryCity,
            pickupLocation: checkout.pickupLocation,
            note: checkout.note,
          },
        });
        // mealId n'est jamais une relation/FK (voir schema.prisma) : le plat a
        // pu être supprimé pendant que le paiement était en cours, l'insertion
        // des lignes figées depuis les instantanés ne doit jamais en dépendre.
        await tx.bonPlanOrderLine.createMany({
          data: lines.map((line) => ({
            orderId: order!.id,
            role: line.role,
            mealId: line.mealId,
            mealNameSnapshot: line.mealNameSnapshot,
            priceMode: line.priceMode,
            pricingId: line.pricingId,
            pricingLabelSnapshot: line.pricingLabelSnapshot,
            unitPrice: line.unitPrice,
            quantity: line.quantity,
            includedItemsSnapshot: line.includedItemsSnapshot ?? Prisma.DbNull,
          })),
        });
      }
      await tx.bonPlanCheckout.update({ where: { id: checkoutId }, data: { status: PaymentStatus.SUCCESS } });
      await enqueueBonPlanOrder(tx, order.id);
      return { order };
    });
    if (result.mismatch) throw new ConflictError('Données de paiement incohérentes.', 'PAYMENT_DATA_MISMATCH');
    return result;
  }

  async purchase(userId: string, data: CreateBonPlanCheckoutDTO) {
    const checkout = await bonPlanCheckoutService.prepare(userId, data);
    const network = resolveNetwork(data.provider);
    const phoneNumber = normalizePaymentPhone(data.phoneNumber);
    feexPayService.assertConfigured();
    const reserved = await this.reserve(userId, checkout.id, phoneNumber, data.provider);
    if ('alreadyIssued' in reserved) {
      return this.describe(checkout.id, reserved.order);
    }
    if (reserved.fresh) {
      const provider = await prisma.provider.findUnique({ where: { id: checkout.providerId } });
      try {
        const response = await feexPayService.requestToPay(network, {
          phoneNumber,
          amount: reserved.attempt.amount,
          description: `Bon plan ${provider?.businessName ?? ''}`.replace(/[^a-zA-Z0-9 ]/g, ' ').trim(),
          callback_info: reserved.attempt.callbackInfo,
        });
        await this.bindReference(reserved.attempt.id, response.reference, response);
        if (response.status === 'FAILED') {
          await this.applyVerified(reserved.attempt.id, { ...response, amount: response.amount ?? reserved.attempt.amount });
        } else if (response.status === 'SUCCESSFUL') {
          await this.synchronize(reserved.attempt.id);
        }
      } catch (error) {
        if (error instanceof FeexPayRequestError && error.definitelyRejected) {
          await prisma.$transaction(async (tx) => {
            await lockBonPlanCheckout(tx, checkout.id);
            const changed = await tx.paymentAttempt.updateMany({
              where: { id: reserved.attempt.id, status: { in: pendingStatuses }, reference: null },
              data: { status: PaymentStatus.FAILED, gatewayResponse: { error: error.code } },
            });
            if (changed.count) {
              await tx.payment.updateMany({
                where: { id: reserved.payment.id, status: { in: pendingStatuses }, transactionId: null },
                data: { status: PaymentStatus.FAILED },
              });
            }
          });
        } else {
          console.warn('[BonPlanPurchase] Awaiting reconciliation for attempt %s', reserved.attempt.id);
        }
      }
    }
    return this.describe(checkout.id);
  }

  private async describe(checkoutId: string, knownOrder?: { id: string } | null) {
    const payment = await prisma.payment.findUniqueOrThrow({ where: { bonPlanCheckoutId: checkoutId } });
    const order = knownOrder !== undefined ? knownOrder : await prisma.bonPlanOrder.findUnique({ where: { checkoutId } });
    return {
      checkoutId,
      paymentId: payment.id,
      reference: payment.transactionId,
      status: payment.status,
      orderId: order?.id ?? null,
      message:
        payment.status === PaymentStatus.SUCCESS
          ? 'Paiement confirmé, commande transmise au restaurant.'
          : payment.status === PaymentStatus.FAILED
            ? 'Paiement refusé. Vous pouvez réessayer.'
            : 'Paiement en cours. Validez sur votre téléphone et ne relancez pas la demande.',
    };
  }

  private async synchronize(attemptId: string) {
    const attempt = await prisma.paymentAttempt.findUniqueOrThrow({ where: { id: attemptId } });
    if (!isPending(attempt.status)) return;
    await prisma.paymentAttempt.update({ where: { id: attemptId }, data: { lastCheckedAt: new Date() } });
    const reference = attempt.reference ?? (await feexPayService.findReference(attempt.callbackInfo, attempt.createdAt));
    if (!reference) {
      if (Date.now() - attempt.createdAt.getTime() > 10 * 60000) {
        await prisma.paymentAttempt.update({
          where: { id: attemptId },
          data: { needsReview: true, reviewReason: 'INITIATION_OUTCOME_UNKNOWN' },
        });
      }
      return;
    }
    const remote = await feexPayService.getDepositStatus(reference);
    if (remote.reference !== reference) {
      throw new ConflictError('Référence de paiement incohérente.', 'PAYMENT_DATA_MISMATCH');
    }
    await this.applyVerified(attemptId, remote);
  }

  async getStatus(checkoutId: string, userId: string) {
    const checkout = await prisma.bonPlanCheckout.findUnique({ where: { id: checkoutId } });
    if (!checkout) throw new NotFoundError('Achat Bons plans introuvable', 'BON_PLAN_CHECKOUT_NOT_FOUND');
    if (checkout.userId !== userId) throw new ForbiddenError('Accès refusé', 'FORBIDDEN');
    const payment = await prisma.payment.findUnique({ where: { bonPlanCheckoutId: checkoutId } });
    if (payment && payment.gateway === 'FEEXPAY' && isPending(payment.status)) {
      const attempt = await prisma.paymentAttempt.findFirst({ where: { paymentId: payment.id, status: { in: pendingStatuses } } });
      if (attempt) {
        try {
          await this.synchronize(attempt.id);
        } catch {
          console.warn('[BonPlanPurchase] Status verification deferred for checkout %s', checkoutId);
        }
      }
    }
    return this.describe(checkoutId);
  }

  // Appelé par l'aiguilleur du webhook partagé une fois qu'il a déterminé que
  // la référence n'appartient ni à un abonnement, ni à QResto, ni à un achat
  // Juna. callback_info n'est qu'un indice de routage : le montant/statut
  // sont toujours revérifiés auprès de FeexPay avant d'acter quoi que ce soit.
  async handleWebhook(payload: FeexPayWebhook) {
    const known = await prisma.paymentAttempt.findFirst({
      where: { reference: payload.reference, gateway: 'FEEXPAY', payment: { bonPlanCheckoutId: { not: null } } },
    });
    if (known && known.status === PaymentStatus.SUCCESS) return { received: true };
    const hint = callbackValue(payload.callback_info);
    const candidate =
      known ??
      (hint
        ? await prisma.paymentAttempt.findFirst({
            where: {
              gateway: 'FEEXPAY',
              payment: { bonPlanCheckoutId: { not: null } },
              callbackInfo: hint,
              reference: null,
              status: { in: pendingStatuses },
            },
          })
        : null);
    if (!candidate) {
      throw new NotFoundError('Tentative de paiement Bons plans introuvable.', 'BON_PLAN_PAYMENT_ATTEMPT_NOT_FOUND');
    }
    const remote = await feexPayService.getDepositStatus(payload.reference);
    if (
      remote.reference !== payload.reference ||
      remote.amount !== payload.amount ||
      (!known && callbackValue(remote.callback_info) !== candidate.callbackInfo)
    ) {
      throw new ValidationError('Notification de paiement incohérente.', 'PAYMENT_DATA_MISMATCH');
    }
    await this.applyVerified(candidate.id, remote);
    return { received: true };
  }

  async reconcilePendingPurchases(limit = 50) {
    if (this.reconciling) return;
    this.reconciling = true;
    try {
      const attempts = await prisma.paymentAttempt.findMany({
        where: {
          gateway: 'FEEXPAY',
          payment: { bonPlanCheckoutId: { not: null } },
          status: { in: pendingStatuses },
          createdAt: { lte: new Date(Date.now() - 60000) },
          OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lte: new Date(Date.now() - 60000) } }],
        },
        orderBy: [{ lastCheckedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
        take: limit,
      });
      for (let i = 0; i < attempts.length; i += 5) {
        await Promise.all(
          attempts.slice(i, i + 5).map((a) =>
            this.synchronize(a.id).catch((error) =>
              console.warn(
                '[BonPlanPurchase] Reconciliation deferred for attempt %s: %s',
                a.id,
                error instanceof Error ? error.message : 'unknown error'
              )
            )
          )
        );
      }
    } finally {
      this.reconciling = false;
    }
  }
}

export default new BonPlanPurchaseService();
