import { randomUUID } from 'crypto';
import prisma from '@/config/database';
import { Prisma, PayoutStatus, Payout } from '@prisma/client';
import feexPayService, {
  callbackValue,
  normalizePaymentPhone,
  FeexPayRequestError,
  sanitizeMotif,
  PayoutStatusResponse,
} from './feexpay.service';
import { sendPayoutSuccessEmail, sendManualPayoutConfirmedEmail } from './email.service';
import { ValidationError } from '@/utils/errors.util';
import { lockPaymentOrder } from '@/utils/payment-lock.util';
import adminEventEmailService from './admin-event-email.service';

const PENDING_STATUSES: PayoutStatus[] = ['PENDING', 'PROCESSING'];
const EMAIL_RETRY_MS = 5 * 60 * 1000;
const isPending = (status: PayoutStatus) => PENDING_STATUSES.includes(status);
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
// Never log a raw error: an AxiosError carries the request config, including the
// Authorization header with the FeexPay merchant token.
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : 'unknown error');

// Messages pour le prestataire : jamais les codes techniques bruts, mais assez
// explicites pour qu'il comprenne s'il doit attendre ou nous contacter.
const REVIEW_REASON_LABELS: Record<string, string> = {
  PROVIDER_PAYOUT_NOT_CONFIGURED:
    "Aucun numéro de réception n'était configuré au moment de l'activation",
  INVALID_PAYOUT_AMOUNT: 'Montant invalide détecté — versement manuel nécessaire',
  PAYOUT_REJECTED: "Le versement automatique a été refusé par l'opérateur Mobile Money",
  AMOUNT_MISMATCH: 'Anomalie détectée sur le montant — vérification en cours',
  RECIPIENT_MISMATCH: 'Anomalie détectée sur le numéro de réception — vérification en cours',
  CALLBACK_MISMATCH: 'Anomalie détectée — vérification en cours',
  GATEWAY_DATA_MISMATCH: 'Anomalie détectée — vérification en cours',
  INITIATION_OUTCOME_UNKNOWN: 'Statut du versement incertain — vérification en cours',
};

// A missing reference never proves that an outbound request did not happen.
const LOCAL_REJECTIONS = [
  'PROVIDER_PAYOUT_NOT_CONFIGURED',
  'INVALID_PAYOUT_AMOUNT',
  'PAYOUT_REJECTED',
];
function isUnsentIntent(payout: Payout) {
  return (
    payout.status === 'PENDING' &&
    !payout.reference &&
    !payout.gatewayResponse &&
    !payout.needsReview
  );
}
function canTriggerPayout(payout: Payout | null) {
  return (
    !payout ||
    isUnsentIntent(payout) ||
    (payout.status === 'FAILED' &&
      !payout.reference &&
      LOCAL_REJECTIONS.includes(payout.reviewReason ?? ''))
  );
}
function canConfirmManualPayout(payout: Payout | null) {
  return (
    !payout ||
    isUnsentIntent(payout) ||
    (payout.status === 'FAILED' &&
      (payout.reviewReason === 'PAYOUT_REJECTED' ||
        (!payout.reference && LOCAL_REJECTIONS.includes(payout.reviewReason ?? ''))))
  );
}

export type PayoutSummaryStatus = 'MANUAL' | 'PROCESSING' | 'SUCCESS' | 'NEEDS_REVIEW';

export interface PayoutSummary {
  automatic: boolean;
  status: PayoutSummaryStatus;
  label: string;
  paidAt: Date | null;
}

function describePayout(payout: Payout | null): PayoutSummary {
  if (!payout) {
    return {
      automatic: false,
      status: 'MANUAL',
      label: "Versement manuel — commande d'avant la mise en place du versement automatique",
      paidAt: null,
    };
  }
  const automatic = payout.mode !== 'MANUAL';
  // Une anomalie détectée pendant la vérification (needsReview) prime toujours
  // sur le statut brut : un versement encore PROCESSING avec needsReview=true
  // (ex. AMOUNT_MISMATCH) ne doit jamais s'afficher comme "en cours" au prestataire.
  if (payout.needsReview) {
    return {
      automatic,
      status: 'NEEDS_REVIEW',
      label:
        REVIEW_REASON_LABELS[payout.reviewReason ?? ''] ??
        "Le versement automatique n'a pas pu être confirmé — vérification en cours par Juna",
      paidAt: null,
    };
  }
  if (payout.status === 'SUCCESS') {
    const label =
      payout.mode === 'MANUAL'
        ? 'Versement manuel confirmé par Juna'
        : payout.mode === 'TRIGGERED'
          ? 'Versé via FeexPay, déclenché par Juna'
          : 'Versé automatiquement';
    return { automatic, status: 'SUCCESS', label, paidAt: payout.paidAt };
  }
  if (payout.status === 'PENDING' || payout.status === 'PROCESSING') {
    return {
      automatic,
      status: 'PROCESSING',
      label:
        payout.mode === 'TRIGGERED'
          ? 'Versement déclenché par Juna en cours'
          : 'Versement automatique en cours',
      paidAt: null,
    };
  }
  // FAILED sans needsReview ne devrait jamais arriver dans ce code : tous les
  // chemins qui posent status=FAILED posent aussi needsReview=true. Filet de
  // sécurité uniquement.
  return {
    automatic: true,
    status: 'NEEDS_REVIEW',
    label: "Le versement automatique n'a pas pu être confirmé — vérification en cours par Juna",
    paidAt: null,
  };
}

export class PayoutService {
  private reconciling = false;

  // À appeler DANS la transaction d'activation de la commande : le Payout existe
  // dès que la commande passe ACTIVE, même si le process s'arrête juste après le
  // commit — rien n'est perdu, la réconciliation reprendra la ligne PENDING.
  async createIntent(
    tx: Prisma.TransactionClient,
    orderId: string,
    providerId: string,
    rawAmount: number
  ) {
    const provider = await tx.provider.findUniqueOrThrow({ where: { id: providerId } });
    const amount = Math.round(rawAmount);

    if (!provider.payoutPhoneNumber || !provider.payoutNetwork) {
      return tx.payout.create({
        data: {
          orderId,
          providerId,
          amount,
          status: 'FAILED',
          needsReview: true,
          reviewReason: 'PROVIDER_PAYOUT_NOT_CONFIGURED',
        },
      });
    }
    if (!(amount > 0)) {
      return tx.payout.create({
        data: {
          orderId,
          providerId,
          amount,
          phoneNumber: provider.payoutPhoneNumber,
          network: provider.payoutNetwork,
          status: 'FAILED',
          needsReview: true,
          reviewReason: 'INVALID_PAYOUT_AMOUNT',
        },
      });
    }
    return tx.payout.create({
      data: {
        orderId,
        providerId,
        amount,
        phoneNumber: provider.payoutPhoneNumber,
        network: provider.payoutNetwork,
        status: 'PENDING',
      },
    });
  }

  // Idempotent et sûr en cas d'appels concurrents (déclenchement immédiat après
  // activation + un passage du cron sur la même ligne) : seule l'exécution qui
  // réclame atomiquement le Payout appelle réellement FeexPay.
  async attemptPayout(payoutId: string) {
    const claimed = await prisma.$transaction(async (tx) => {
      const intent = await tx.payout.findUniqueOrThrow({ where: { id: payoutId } });
      // Un versement par commande (automatique à l'activation, ou déclenché/
      // confirmé manuellement par l'admin ci-dessous) reste propre aux
      // abonnements — un lot Juna a son propre service (orderId vide ici).
      if (!intent.orderId) throw new Error('Expected a single-order payout');
      await lockPaymentOrder(tx, intent.orderId);
      return tx.payout.updateMany({
        where: {
          id: payoutId,
          status: 'PENDING',
          reference: null,
          gatewayResponse: { equals: Prisma.DbNull },
        },
        data: { status: 'PROCESSING' },
      });
    });
    if (claimed.count === 0) return;

    const payout = await prisma.payout.findUniqueOrThrow({
      where: { id: payoutId },
      include: { order: true },
    });
    if (!payout.phoneNumber || !payout.network || !payout.order || !payout.orderId) return;

    try {
      const initiation = await feexPayService.initiatePayout(payout.network, {
        phoneNumber: payout.phoneNumber,
        amount: payout.amount,
        motif: sanitizeMotif(`Versement ${payout.order.orderNumber}`),
        callback_info: payout.orderId,
      });
      await this.bindReference(payout.id, initiation.reference, initiation);

      // La réponse d'initiation n'est jamais une confirmation : FeexPay exige de
      // repasser par l'endpoint de statut avant d'acter un virement.
      try {
        const verified = await feexPayService.getPayoutStatus(initiation.reference);
        await this.applyVerified(payout.id, verified, initiation.reference);
      } catch (error) {
        console.warn(
          '[Payout] Verification deferred for payout %s: %s',
          payout.id,
          errorMessage(error)
        );
      }
    } catch (error) {
      if (error instanceof FeexPayRequestError && error.definitelyRejected) {
        await prisma.payout.updateMany({
          where: { id: payout.id, status: 'PROCESSING', reference: null },
          data: {
            status: 'FAILED',
            needsReview: true,
            reviewReason: 'PAYOUT_REJECTED',
            // Garde le motif réel du rejet (jamais la requête, jamais le token) :
            // sans ça, "refusé" ne dit pas pourquoi, ni à l'admin ni à nous.
            gatewayResponse: error.details ? json(error.details) : undefined,
          },
        });
      }
      // Échec ambigu (timeout/5xx) : on reste en PROCESSING sans reference. La
      // réconciliation tentera de retrouver la trace via l'historique FeexPay,
      // jamais via un nouvel appel à initiatePayout (risque de double virement).
    }
  }

  private async bindReference(payoutId: string, reference: string, response: unknown) {
    await prisma.payout.updateMany({
      where: { id: payoutId, status: 'PROCESSING', reference: null },
      data: { reference, gatewayResponse: json(response) },
    });
  }

  private async applyVerified(
    payoutId: string,
    remote: PayoutStatusResponse,
    expectedReference: string
  ) {
    const payout = await prisma.payout.findUniqueOrThrow({ where: { id: payoutId } });
    if (!isPending(payout.status)) return;
    // Même garde que attemptPayout : ce chemin ne traite qu'un versement par
    // commande d'abonnement, jamais un lot Juna (qui a son propre service).
    const orderId = payout.orderId;
    if (!orderId) throw new Error('Expected a single-order payout');

    const finalStatus: PayoutStatus | null =
      remote.status === 'SUCCESSFUL' ? 'SUCCESS' : remote.status === 'FAILED' ? 'FAILED' : null;
    let reviewReason: string | null = null;
    if (
      remote.reference !== expectedReference ||
      (payout.reference && remote.reference !== payout.reference)
    ) {
      reviewReason = 'GATEWAY_DATA_MISMATCH';
    } else if (
      (finalStatus && remote.amount === undefined) ||
      (remote.amount !== undefined &&
        (!Number.isSafeInteger(remote.amount) || remote.amount !== payout.amount))
    ) {
      reviewReason = 'AMOUNT_MISMATCH';
    } else {
      const phone = remote.phoneNumber ?? remote.phone_number;
      if (finalStatus && !phone) reviewReason = 'RECIPIENT_MISMATCH';
      else if (phone) {
        try {
          if (
            !payout.phoneNumber ||
            normalizePaymentPhone(phone) !== normalizePaymentPhone(payout.phoneNumber)
          ) {
            reviewReason = 'RECIPIENT_MISMATCH';
          }
        } catch {
          reviewReason = 'RECIPIENT_MISMATCH';
        }
      }
      // FeexPay may omit this field or return null for an already identified
      // reference. A supplied callback must nevertheless match the exact order.
      if (
        remote.callback_info !== undefined &&
        remote.callback_info !== null &&
        remote.callback_info !== '' &&
        callbackValue(remote.callback_info) !== orderId
      )
        reviewReason = 'CALLBACK_MISMATCH';
    }
    if (reviewReason) {
      await prisma.payout.updateMany({
        where: { id: payoutId, status: { in: PENDING_STATUSES } },
        data: {
          needsReview: true,
          reviewReason,
          lastCheckedAt: new Date(),
          gatewayResponse: json(remote),
        },
      });
      return;
    }
    if (!finalStatus) {
      await prisma.payout.updateMany({
        where: { id: payoutId, status: { in: PENDING_STATUSES } },
        data: { lastCheckedAt: new Date() },
      });
      return;
    }

    // Transition conditionnelle : une seule exécution concurrente peut faire
    // gagner ce updateMany, donc un seul email de succès peut jamais partir.
    const applied = await prisma.$transaction(async (tx) => {
      await lockPaymentOrder(tx, orderId);
      const changed = await tx.payout.updateMany({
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
      if (changed.count === 1 && finalStatus === 'SUCCESS') {
        await adminEventEmailService.enqueue(tx, 'PAYOUT_SUCCEEDED', orderId);
      }
      return changed;
    });
    if (applied.count === 1 && finalStatus === 'SUCCESS') {
      void adminEventEmailService.deliverForOrder('PAYOUT_SUCCEEDED', orderId).catch(() => {
        console.error('[Admin email] Payout alert deferred for order %s', orderId);
      });
      await this.deliverSuccessEmail(payoutId);
    }
  }

  // Même mécanisme que PaymentEmailService : bail atomique par jeton pour
  // survivre à un crash ou une course entre deux workers, backoff en cas de
  // panne d'envoi (jamais traité comme un échec du virement lui-même).
  private async deliverSuccessEmail(payoutId: string) {
    const claim = randomUUID();
    const reserved = await prisma.payout.updateMany({
      where: {
        id: payoutId,
        status: 'SUCCESS',
        successEmailSentAt: null,
        OR: [
          { successEmailNextAttemptAt: null },
          { successEmailNextAttemptAt: { lte: new Date() } },
        ],
      },
      data: {
        successEmailClaimToken: claim,
        successEmailNextAttemptAt: new Date(Date.now() + EMAIL_RETRY_MS),
      },
    });
    if (reserved.count !== 1) return;

    try {
      const payout = await prisma.payout.findUniqueOrThrow({
        where: { id: payoutId },
        include: { order: true, provider: { include: { user: true } } },
      });
      // Cette méthode ne sert aujourd'hui que les versements par commande
      // d'abonnement — un lot Juna aura son propre envoi, avec N commandes.
      if (!payout.order) throw new Error('Expected a single-order payout');
      const sendEmail =
        payout.mode === 'MANUAL' ? sendManualPayoutConfirmedEmail : sendPayoutSuccessEmail;
      await sendEmail(payout.provider.user.email, payout.provider.user.name, {
        orderNumber: payout.order.orderNumber,
        amount: payout.amount,
        payoutId: payout.id,
      });
      await prisma.payout.updateMany({
        where: { id: payoutId, successEmailClaimToken: claim },
        data: {
          successEmailSentAt: new Date(),
          successEmailClaimToken: null,
          successEmailNextAttemptAt: null,
        },
      });
    } catch (error) {
      console.error(
        '[Payout] Success email deferred for payout %s: %s',
        payoutId,
        errorMessage(error)
      );
      await prisma.payout.updateMany({
        where: { id: payoutId, successEmailClaimToken: claim },
        data: { successEmailClaimToken: null },
      });
    }
  }

  async sendPendingSuccessEmails(limit = 50) {
    const payouts = await prisma.payout.findMany({
      where: {
        // Un lot Juna (orderId vide) aura son propre envoi — jamais mélangé
        // à celui des versements par commande d'abonnement.
        orderId: { not: null },
        status: 'SUCCESS',
        successEmailSentAt: null,
        OR: [
          { successEmailNextAttemptAt: null },
          { successEmailNextAttemptAt: { lte: new Date() } },
        ],
      },
      take: limit,
    });
    for (const payout of payouts) {
      await this.deliverSuccessEmail(payout.id).catch((error) =>
        console.error(
          '[Payout] Success email deferred for payout %s: %s',
          payout.id,
          errorMessage(error)
        )
      );
    }
  }

  private async synchronize(payoutId: string) {
    const payout = await prisma.payout.findUniqueOrThrow({ where: { id: payoutId } });
    if (!isPending(payout.status)) return;
    // reconcilePendingPayouts() ne sélectionne que des versements par
    // commande (orderId non nul) — un lot Juna a sa propre réconciliation.
    if (!payout.orderId) throw new Error('Expected a single-order payout');

    // Jamais tentée (ex. crash juste après l'activation, avant le déclenchement
    // immédiat) : on relance l'attempt normalement, la réclamation atomique
    // garantit qu'un seul appel réseau partira.
    if (payout.status === 'PENDING' && !payout.reference && !payout.gatewayResponse) {
      await this.attemptPayout(payoutId);
      return;
    }

    await prisma.payout.update({ where: { id: payoutId }, data: { lastCheckedAt: new Date() } });

    let reference = payout.reference;
    if (!reference) {
      try {
        reference = await feexPayService.findPayoutReference(payout.orderId, payout.createdAt);
      } catch (error) {
        console.warn(
          '[Payout] History lookup failed for payout %s: %s',
          payoutId,
          errorMessage(error)
        );
        return;
      }
    }
    if (!reference) {
      if (Date.now() - payout.createdAt.getTime() > 10 * 60000) {
        await prisma.payout.update({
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
      console.warn('[Payout] Status check failed for payout %s: %s', payoutId, errorMessage(error));
      return;
    }
    if (remote.reference === reference && !payout.reference)
      await this.bindReference(payoutId, reference, remote);
    await this.applyVerified(payoutId, remote, reference);
  }

  // Vue prestataire : chaque commande payée et activée, avec le suivi (ou
  // l'absence de suivi) de son versement — pour que le prestataire voie
  // lui-même ce qui a été versé automatiquement et ce qui ne l'a pas été.
  async listForProvider(providerId: string, opts: { page?: number; limit?: number } = {}) {
    const page = Math.max(1, opts.page ?? 1);
    const limit = Math.min(50, Math.max(1, opts.limit ?? 20));
    const skip = (page - 1) * limit;

    const where: Prisma.OrderWhereInput = {
      subscription: { providerId },
      status: { in: ['ACTIVE', 'COMPLETED'] },
    };

    const [orders, total] = await Promise.all([
      prisma.order.findMany({
        where,
        include: {
          subscription: { select: { name: true } },
          user: { select: { name: true } },
          payout: true,
        },
        orderBy: [{ activatedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
        skip,
        take: limit,
      }),
      prisma.order.count({ where }),
    ]);

    return {
      items: orders.map((order) => ({
        orderId: order.id,
        orderNumber: order.orderNumber,
        // Garanti non nul par le filtre where (subscription: { providerId }) ci-dessus.
        subscriptionName: order.subscription!.name,
        clientName: order.user.name,
        clientAmount: order.amount,
        providerAmount: order.providerAmount,
        // null seulement pour une commande activée avant l'ajout de ce champ —
        // jamais remplacé par une autre date qui tromperait sur le moment réel.
        activatedAt: order.activatedAt,
        payout: describePayout(order.payout),
      })),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  // Vue admin : tous les prestataires, avec de quoi filtrer sur ce qui reste à
  // régler (pas encore payé automatiquement et pas encore confirmé manuellement).
  async listForAdmin(opts: { page?: number; limit?: number; needsAction?: boolean } = {}) {
    const page = Math.max(1, opts.page ?? 1);
    const limit = Math.min(50, Math.max(1, opts.limit ?? 20));
    const skip = (page - 1) * limit;

    const where: Prisma.OrderWhereInput = {
      status: { in: ['ACTIVE', 'COMPLETED'] },
      // Cette vue ne traite que le versement par commande d'abonnement — une
      // commande Juna COMPLETED existe désormais aussi avec ces statuts, mais
      // elle est réglée par lot via le service Juna, jamais ici.
      subscriptionId: { not: null },
      ...(opts.needsAction
        ? { OR: [{ payout: null }, { payout: { status: { not: 'SUCCESS' } } }] }
        : {}),
    };

    const [orders, total] = await Promise.all([
      prisma.order.findMany({
        where,
        include: {
          subscription: {
            select: {
              name: true,
              provider: {
                select: {
                  id: true,
                  businessName: true,
                  payoutPhoneNumber: true,
                  payoutNetwork: true,
                },
              },
            },
          },
          user: { select: { name: true } },
          payout: true,
        },
        orderBy: [{ activatedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
        skip,
        take: limit,
      }),
      prisma.order.count({ where }),
    ]);

    return {
      items: orders.map((order) => ({
        orderId: order.id,
        orderNumber: order.orderNumber,
        orderStatus: order.status,
        // Garanti non nul par le filtre where (subscriptionId: { not: null }) ci-dessus.
        subscriptionName: order.subscription!.name,
        providerId: order.subscription!.provider.id,
        providerName: order.subscription!.provider.businessName,
        providerConfigured: !!(
          order.subscription!.provider.payoutPhoneNumber && order.subscription!.provider.payoutNetwork
        ),
        clientName: order.user.name,
        clientAmount: order.amount,
        providerAmount: order.providerAmount,
        activatedAt: order.activatedAt,
        payout: {
          ...describePayout(order.payout),
          id: order.payout?.id ?? null,
          mode: order.payout?.mode ?? null,
          reference: order.payout?.reference ?? null,
          reviewReason: order.payout?.reviewReason ?? null,
          gatewayResponse: order.payout?.gatewayResponse ?? null,
          // Déclencher n'est sûr que si aucune tentative réelle n'a encore eu lieu :
          // une référence FeexPay déjà liée signifie qu'un virement a pu partir.
          canTrigger:
            canTriggerPayout(order.payout) &&
            order.providerAmount >= 50 &&
            Number.isSafeInteger(order.providerAmount) &&
            !!(
              order.subscription!.provider.payoutPhoneNumber &&
              order.subscription!.provider.payoutNetwork
            ),
          canConfirmManual: canConfirmManualPayout(order.payout),
        },
      })),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  // Serialize every administrative transition with activation and outbound claims.
  // Network calls are outside the transaction. An uncertain request is never reset.
  async adminConfirmManual(orderId: string, amount?: number) {
    const payout = await prisma.$transaction(async (tx) => {
      await lockPaymentOrder(tx, orderId);
      const order = await tx.order.findUniqueOrThrow({
        where: { id: orderId },
        include: { subscription: { select: { providerId: true } } },
      });
      if (!['ACTIVE', 'COMPLETED'].includes(order.status)) {
        throw new ValidationError(
          "Cette commande n'est pas éligible à un versement.",
          'ORDER_NOT_ELIGIBLE'
        );
      }
      // Une commande Juna (COMPLETED) se règle par lot, jamais via ce chemin
      // par commande unique — voir le service de versement Juna.
      if (!order.subscription) {
        throw new ValidationError(
          "Cette commande n'est pas un abonnement : utilisez le pilotage des lots Juna.",
          'ORDER_NOT_ELIGIBLE'
        );
      }
      const finalAmount = amount ?? order.providerAmount;
      if (!Number.isSafeInteger(finalAmount) || finalAmount <= 0) {
        throw new ValidationError(
          'Précisez un montant entier strictement positif réellement versé.',
          'INVALID_PAYOUT_AMOUNT'
        );
      }
      const existing = await tx.payout.findUnique({ where: { orderId } });
      if (!canConfirmManualPayout(existing)) {
        throw new ValidationError(
          'Un versement est déjà payé, en cours ou incertain. Vérifiez sa situation avant toute confirmation manuelle.',
          'PAYOUT_ATTEMPT_IN_PROGRESS'
        );
      }
      const data = {
        status: 'SUCCESS' as const,
        mode: 'MANUAL' as const,
        amount: finalAmount,
        paidAt: new Date(),
        needsReview: false,
        reviewReason: null,
      };
      const recorded = await (existing
        ? tx.payout.update({ where: { id: existing.id }, data })
        : tx.payout.create({
            data: { orderId, providerId: order.subscription.providerId, ...data },
          }));
      await adminEventEmailService.enqueue(tx, 'PAYOUT_SUCCEEDED', orderId);
      return recorded;
    });
    void adminEventEmailService.deliverForOrder('PAYOUT_SUCCEEDED', orderId).catch(() => {
      console.error('[Admin email] Manual payout alert deferred for order %s', orderId);
    });
    // Same durable lease and retry path for manual and FeexPay confirmation emails.
    await this.deliverSuccessEmail(payout.id).catch((error) => {
      console.error('[Payout] Manual confirmation email deferred: %s', errorMessage(error));
    });
    return payout;
  }

  async adminTriggerPayout(orderId: string) {
    const payout = await prisma.$transaction(async (tx) => {
      await lockPaymentOrder(tx, orderId);
      const order = await tx.order.findUniqueOrThrow({
        where: { id: orderId },
        include: { subscription: { select: { providerId: true } } },
      });
      if (!['ACTIVE', 'COMPLETED'].includes(order.status)) {
        throw new ValidationError(
          "Cette commande n'est pas éligible à un versement.",
          'ORDER_NOT_ELIGIBLE'
        );
      }
      // Une commande Juna (COMPLETED) se règle par lot, jamais via ce chemin
      // par commande unique — voir le service de versement Juna.
      if (!order.subscription) {
        throw new ValidationError(
          "Cette commande n'est pas un abonnement : utilisez le pilotage des lots Juna.",
          'ORDER_NOT_ELIGIBLE'
        );
      }
      if (!Number.isSafeInteger(order.providerAmount) || order.providerAmount < 50) {
        throw new ValidationError(
          'Le montant à envoyer doit être entier et au moins égal à 50 FCFA.',
          'INVALID_PAYOUT_AMOUNT'
        );
      }
      const existing = await tx.payout.findUnique({ where: { orderId } });
      if (!canTriggerPayout(existing)) {
        throw new ValidationError(
          'Une tentative est déjà payée, en cours ou incertaine. Aucun nouveau virement ne sera envoyé.',
          'PAYOUT_ALREADY_ATTEMPTED'
        );
      }
      // An unclaimed PENDING intent is already safe to attempt. Never reset it:
      // another admin or the cron may claim it immediately after this commit.
      if (existing && isUnsentIntent(existing)) {
        return tx.payout.update({ where: { id: existing.id }, data: { mode: 'TRIGGERED' } });
      }
      const provider = await tx.provider.findUniqueOrThrow({
        where: { id: order.subscription.providerId },
      });
      if (!provider.payoutPhoneNumber || !provider.payoutNetwork) {
        throw new ValidationError(
          "Le prestataire n'a pas configuré de numéro de réception.",
          'PROVIDER_PAYOUT_NOT_CONFIGURED'
        );
      }
      const data = {
        status: 'PENDING' as const,
        mode: 'TRIGGERED' as const,
        needsReview: false,
        reviewReason: null,
        amount: order.providerAmount,
        phoneNumber: provider.payoutPhoneNumber,
        network: provider.payoutNetwork,
        gatewayResponse: Prisma.DbNull,
      };
      return existing
        ? tx.payout.update({ where: { id: existing.id }, data })
        : tx.payout.create({ data: { orderId, providerId: provider.id, ...data } });
    });
    await this.attemptPayout(payout.id);
  }

  async reconcilePendingPayouts(limit = 50) {
    if (this.reconciling) return;
    this.reconciling = true;
    try {
      const payouts = await prisma.payout.findMany({
        where: {
          // Un lot Juna (orderId vide) a sa propre réconciliation — jamais
          // mélangé à celle des versements par commande d'abonnement.
          orderId: { not: null },
          status: { in: PENDING_STATUSES },
          createdAt: { lte: new Date(Date.now() - 60000) },
          OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lte: new Date(Date.now() - 60000) } }],
        },
        orderBy: [{ lastCheckedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
        take: limit,
      });
      for (let i = 0; i < payouts.length; i += 5) {
        await Promise.all(
          payouts
            .slice(i, i + 5)
            .map((payout) =>
              this.synchronize(payout.id).catch((error) =>
                console.warn(
                  '[Payout] Reconciliation deferred for payout %s: %s',
                  payout.id,
                  errorMessage(error)
                )
              )
            )
        );
      }
      await this.sendPendingSuccessEmails();
    } finally {
      this.reconciling = false;
    }
  }
}

export default new PayoutService();
