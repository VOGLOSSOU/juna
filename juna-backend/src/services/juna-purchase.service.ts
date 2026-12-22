import { enqueueJunaPurchase } from './juna-event.service';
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
import junaCheckoutService, { lockJunaCheckout } from './juna-checkout.service';
import { ForbiddenError, ConflictError, NotFoundError, ValidationError } from '@/utils/errors.util';
import type { FeexPayWebhook } from '@/validators/payment.validator';

const pendingStatuses: PaymentStatus[] = [PaymentStatus.PENDING, PaymentStatus.PROCESSING];
const isPending = (status: PaymentStatus) => pendingStatuses.includes(status);
const json = (value: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

export class JunaPurchaseService {
  private reconciling = false;

  private async reserve(userId: string, checkoutId: string, phoneNumber: string, provider: string) {
    return prisma.$transaction(async (tx) => {
      const checkout = await lockJunaCheckout(tx, checkoutId);
      if (checkout.userId !== userId) throw new ForbiddenError('Accès refusé', 'FORBIDDEN');
      if (checkout.status === PaymentStatus.SUCCESS) {
        const purchase = await tx.junaPurchase.findUnique({ where: { checkoutId } });
        return { checkout, purchase, fresh: false as const, alreadyIssued: true as const };
      }
      const existing = await tx.payment.findUnique({ where: { junaCheckoutId: checkoutId } });
      if (existing && existing.status !== PaymentStatus.FAILED) {
        if (existing.gateway === 'FEEXPAY' && isPending(existing.status)) {
          const attempt = await tx.paymentAttempt.findFirst({
            where: { paymentId: existing.id, status: { in: pendingStatuses } },
          });
          if (attempt) return { payment: existing, attempt, checkout, fresh: false as const };
        }
        throw new ConflictError(
          'Un paiement est déjà en cours ou nécessite un contrôle.',
          'PAYMENT_ALREADY_PROCESSED'
        );
      }
      if (
        existing &&
        (await tx.paymentAttempt.count({
          where: {
            paymentId: existing.id,
            OR: [{ status: { in: pendingStatuses } }, { needsReview: true }],
          },
        }))
      ) {
        throw new ConflictError(
          'Ce paiement nécessite un contrôle avant une nouvelle tentative.',
          'PAYMENT_REVIEW_REQUIRED'
        );
      }
      const amount = checkout.amount;
      if (!Number.isFinite(amount) || amount < 100 || amount > 2000000) {
        throw new ValidationError(
          'Le montant doit être compris entre 100 et 2 000 000 FCFA.',
          'INVALID_PAYMENT_AMOUNT'
        );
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
        : await tx.payment.create({ data: { ...paymentData, junaCheckoutId: checkoutId, userId } });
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
    const initial = await prisma.paymentAttempt.findUniqueOrThrow({
      where: { id: attemptId },
      include: { payment: true },
    });
    const checkoutId = initial.payment.junaCheckoutId;
    if (!checkoutId || initial.payment.orderId) throw new Error('Expected a Juna checkout payment');
    return prisma.$transaction(async (tx) => {
      await lockJunaCheckout(tx, checkoutId);
      const attempt = await tx.paymentAttempt.findUniqueOrThrow({ where: { id: attemptId } });
      if (attempt.reference && attempt.reference !== reference) {
        throw new ConflictError(
          'La référence de paiement ne correspond pas.',
          'PAYMENT_REFERENCE_MISMATCH'
        );
      }
      await tx.paymentAttempt.update({
        where: { id: attemptId },
        data: {
          reference,
          ...(response && isPending(attempt.status) ? { gatewayResponse: json(response) } : {}),
        },
      });
      await tx.payment.updateMany({
        where: {
          id: attempt.paymentId,
          status: { in: pendingStatuses },
          OR: [{ transactionId: null }, { transactionId: reference }],
        },
        data: { transactionId: reference },
      });
    });
  }

  // Issues the pass exactly once per checkout, under the checkout's row lock —
  // a concurrent webhook/poll/reconciliation call for the same checkout can
  // never create a second JunaPurchase.
  private async applyVerified(attemptId: string, remote: DepositStatusResponse) {
    const initial = await prisma.paymentAttempt.findUniqueOrThrow({
      where: { id: attemptId },
      include: { payment: true },
    });
    const checkoutId = initial.payment.junaCheckoutId;
    if (!checkoutId || initial.payment.orderId) throw new Error('Expected a Juna checkout payment');
    const result = await prisma.$transaction(async (tx) => {
      const checkout = await lockJunaCheckout(tx, checkoutId);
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
      // Un SUCCESS déjà acté est une confirmation redondante : rien à refaire.
      if (attempt.status === PaymentStatus.SUCCESS) return {};
      // Un FAILED qui reçoit maintenant un SUCCESSFUL est une contradiction réelle
      // (l'argent a pu partir malgré l'échec initial) : jamais réémis aveuglément,
      // toujours signalé pour contrôle manuel. Un FAILED confirmé par un nouveau
      // FAILED reste un no-op silencieux.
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
        remote.status === 'SUCCESSFUL'
          ? PaymentStatus.SUCCESS
          : remote.status === 'FAILED'
            ? PaymentStatus.FAILED
            : null;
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

      let purchase = await tx.junaPurchase.findUnique({ where: { checkoutId } });
      if (!purchase) {
        const mealsTotal = checkout.mealsIncludedSnapshot + checkout.bonusMealsSnapshot;
        const purchasedAt = new Date();
        purchase = await tx.junaPurchase.create({
          data: {
            userId: checkout.userId,
            offerId: checkout.offerId,
            checkoutId,
            mealsTotal,
            mealsRemaining: mealsTotal,
            purchasedAt,
            expiresAt: new Date(purchasedAt.getTime() + checkout.validityDaysSnapshot * 86400000),
          },
        });
        await tx.junaCreditMovement.create({
          data: { purchaseId: purchase.id, type: 'GRANTED', quantity: mealsTotal },
        });
      }
      await tx.junaCheckout.update({ where: { id: checkoutId }, data: { status: PaymentStatus.SUCCESS } });
      await enqueueJunaPurchase(tx, checkoutId);
      return { purchase };
    });
    if (result.mismatch)
      throw new ConflictError('Données de paiement incohérentes.', 'PAYMENT_DATA_MISMATCH');
    return result;
  }

  async purchase(
    userId: string,
    offerId: string,
    data: { clientRequestId: string; phoneNumber: string; provider: string }
  ) {
    const checkout = await junaCheckoutService.prepare(userId, offerId, data.clientRequestId);
    const network = resolveNetwork(data.provider);
    const phoneNumber = normalizePaymentPhone(data.phoneNumber);
    feexPayService.assertConfigured();
    const reserved = await this.reserve(userId, checkout.id, phoneNumber, data.provider);
    if ('alreadyIssued' in reserved) {
      return this.describe(checkout.id, reserved.purchase);
    }
    if (reserved.fresh) {
      try {
        const response = await feexPayService.requestToPay(network, {
          phoneNumber,
          amount: reserved.attempt.amount,
          description: `Pass Juna ${checkout.offerNameSnapshot ?? ''}`
            .replace(/[^a-zA-Z0-9 ]/g, ' ')
            .trim(),
          callback_info: reserved.attempt.callbackInfo,
        });
        await this.bindReference(reserved.attempt.id, response.reference, response);
        if (response.status === 'FAILED') {
          await this.applyVerified(reserved.attempt.id, {
            ...response,
            amount: response.amount ?? reserved.attempt.amount,
          });
        } else if (response.status === 'SUCCESSFUL') {
          await this.synchronize(reserved.attempt.id);
        }
      } catch (error) {
        if (error instanceof FeexPayRequestError && error.definitelyRejected) {
          await prisma.$transaction(async (tx) => {
            await lockJunaCheckout(tx, checkout.id);
            const changed = await tx.paymentAttempt.updateMany({
              where: { id: reserved.attempt.id, status: { in: pendingStatuses }, reference: null },
              data: { status: PaymentStatus.FAILED, gatewayResponse: { error: error.code } },
            });
            if (changed.count)
              await tx.payment.updateMany({
                where: { id: reserved.payment.id, status: { in: pendingStatuses }, transactionId: null },
                data: { status: PaymentStatus.FAILED },
              });
          });
        } else {
          console.warn('[JunaPurchase] Awaiting reconciliation for attempt %s', reserved.attempt.id);
        }
      }
    }
    return this.describe(checkout.id);
  }

  private async describe(checkoutId: string, knownPurchase?: { id: string } | null) {
    const payment = await prisma.payment.findUniqueOrThrow({ where: { junaCheckoutId: checkoutId } });
    const purchase =
      knownPurchase !== undefined
        ? knownPurchase
        : await prisma.junaPurchase.findUnique({ where: { checkoutId } });
    return {
      checkoutId,
      paymentId: payment.id,
      reference: payment.transactionId,
      status: payment.status,
      purchaseId: purchase?.id ?? null,
      message:
        payment.status === PaymentStatus.SUCCESS
          ? 'Paiement confirmé, pass Juna émis.'
          : payment.status === PaymentStatus.FAILED
            ? 'Paiement refusé. Vous pouvez réessayer.'
            : 'Paiement en cours. Validez sur votre téléphone et ne relancez pas la demande.',
    };
  }

  private async synchronize(attemptId: string) {
    const attempt = await prisma.paymentAttempt.findUniqueOrThrow({ where: { id: attemptId } });
    if (!isPending(attempt.status)) return;
    await prisma.paymentAttempt.update({ where: { id: attemptId }, data: { lastCheckedAt: new Date() } });
    const reference =
      attempt.reference ?? (await feexPayService.findReference(attempt.callbackInfo, attempt.createdAt));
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

  // Le nom/type affichés sont ceux figés au checkout, jamais l'offre courante :
  // l'offre peut être modifiée après coup (prix, mealType, composition) sans
  // jamais changer ce que ce pass déjà acheté donne réellement droit.
  async listForUser(userId: string) {
    const purchases = await prisma.junaPurchase.findMany({
      where: { userId },
      orderBy: { purchasedAt: 'desc' },
      include: {
        checkout: { select: { offerNameSnapshot: true, mealTypeSnapshot: true, itemsSnapshot: true } },
      },
    });
    return this.withItemAvailability(purchases);
  }

  // Vue support/admin, tous les pass confondus — lecture seule, disponibilité
  // des plats non calculée ici (coûteux sur un volume d'abonnés, pas requis
  // pour cette liste de support).
  async listForAdmin(opts: { userId?: string; search?: string; page?: number; limit?: number } = {}) {
    const page = Math.max(1, opts.page ?? 1);
    const limit = Math.min(50, Math.max(1, opts.limit ?? 20));
    const where: Prisma.JunaPurchaseWhereInput = {
      ...(opts.userId ? { userId: opts.userId } : {}),
      ...(opts.search
        ? { user: { OR: [{ name: { contains: opts.search, mode: 'insensitive' } }, { email: { contains: opts.search, mode: 'insensitive' } }] } }
        : {}),
    };
    const [items, total] = await Promise.all([
      prisma.junaPurchase.findMany({
        where,
        include: {
          user: { select: { name: true, email: true } },
          checkout: { select: { offerNameSnapshot: true, mealTypeSnapshot: true } },
        },
        orderBy: { purchasedAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.junaPurchase.count({ where }),
    ]);
    return { items, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
  }

  async getById(purchaseId: string, userId: string) {
    const purchase = await prisma.junaPurchase.findUnique({
      where: { id: purchaseId },
      include: {
        checkout: { select: { offerNameSnapshot: true, mealTypeSnapshot: true, itemsSnapshot: true } },
      },
    });
    if (!purchase || purchase.userId !== userId) throw new NotFoundError('Pass Juna introuvable', 'JUNA_PURCHASE_NOT_FOUND');
    const [withAvailability] = await this.withItemAvailability([purchase]);
    return withAvailability;
  }

  // Un plat retiré de l'offre après l'achat reste commandable tant qu'il est
  // réellement disponible au restaurant : la disponibilité affichée ne dépend
  // que du plat lui-même (actif, restaurant approuvé), jamais de la liste
  // actuelle de l'offre. Un plat devenu indisponible/supprimé est signalé
  // ici, sans jamais modifier les droits figés (itemsSnapshot) ni les crédits.
  private async withItemAvailability<T extends { checkout: { itemsSnapshot: Prisma.JsonValue } }>(purchases: T[]) {
    const mealIds = new Set<string>();
    for (const purchase of purchases) {
      const items = (purchase.checkout.itemsSnapshot as Array<{ mealId: string }> | null) ?? [];
      for (const item of items) mealIds.add(item.mealId);
    }
    const meals = mealIds.size
      ? await prisma.meal.findMany({
          where: { id: { in: [...mealIds] } },
          select: { id: true, isActive: true, provider: { select: { status: true } } },
        })
      : [];
    const available = new Map(meals.map((meal) => [meal.id, meal.isActive && meal.provider.status === 'APPROVED']));
    return purchases.map((purchase) => ({
      ...purchase,
      checkout: {
        ...purchase.checkout,
        itemsSnapshot: ((purchase.checkout.itemsSnapshot as Array<Record<string, unknown>> | null) ?? []).map(
          (item) => ({ ...item, available: available.get(item.mealId as string) ?? false })
        ),
      },
    }));
  }

  async getStatus(checkoutId: string, userId: string) {
    const checkout = await prisma.junaCheckout.findUnique({ where: { id: checkoutId } });
    if (!checkout) throw new NotFoundError('Achat Juna introuvable', 'JUNA_CHECKOUT_NOT_FOUND');
    if (checkout.userId !== userId) throw new ForbiddenError('Accès refusé', 'FORBIDDEN');
    const payment = await prisma.payment.findUnique({ where: { junaCheckoutId: checkoutId } });
    if (payment && payment.gateway === 'FEEXPAY' && isPending(payment.status)) {
      const attempt = await prisma.paymentAttempt.findFirst({
        where: { paymentId: payment.id, status: { in: pendingStatuses } },
      });
      if (attempt) {
        try {
          await this.synchronize(attempt.id);
        } catch {
          console.warn('[JunaPurchase] Status verification deferred for checkout %s', checkoutId);
        }
      }
    }
    return this.describe(checkoutId);
  }

  // Appelé par l'aiguilleur du webhook partagé une fois qu'il a déterminé que
  // la référence n'appartient ni à un abonnement, ni à QResto. callback_info
  // n'est qu'un indice de routage : le montant/statut sont toujours revérifiés
  // auprès de FeexPay avant d'acter quoi que ce soit.
  async handleWebhook(payload: FeexPayWebhook) {
    const known = await prisma.paymentAttempt.findFirst({
      where: { reference: payload.reference, gateway: 'FEEXPAY', payment: { junaCheckoutId: { not: null } } },
    });
    // Déjà acté avec succès : confirmation redondante, rien à refaire (idempotence).
    // Un FAILED, en revanche, n'est jamais court-circuité ici : une confirmation
    // tardive qui le contredirait doit être revérifiée et signalée, jamais ignorée
    // silencieusement (voir applyVerified).
    if (known && known.status === PaymentStatus.SUCCESS) return { received: true };
    const hint = callbackValue(payload.callback_info);
    const candidate =
      known ??
      (hint
        ? await prisma.paymentAttempt.findFirst({
            where: {
              gateway: 'FEEXPAY',
              payment: { junaCheckoutId: { not: null } },
              callbackInfo: hint,
              reference: null,
              status: { in: pendingStatuses },
            },
          })
        : null);
    if (!candidate)
      throw new NotFoundError('Tentative de paiement Juna introuvable.', 'JUNA_PAYMENT_ATTEMPT_NOT_FOUND');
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
          payment: { junaCheckoutId: { not: null } },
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
                '[JunaPurchase] Reconciliation deferred for attempt %s: %s',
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

export default new JunaPurchaseService();
