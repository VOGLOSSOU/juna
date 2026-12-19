import { randomUUID } from 'crypto';
import prisma from '@/config/database';
import { Prisma } from '@prisma/client';
import feexPayService, {
  resolveNetwork,
  normalizePaymentPhone,
  sanitizeMotif,
  callbackValue,
  FeexPayRequestError,
  type DepositStatusResponse,
} from '@/services/feexpay.service';
import type { FeexPayWebhook } from '@/validators/payment.validator';
import restaurantRepository from '../repositories/restaurant.repository';
import tableRepository from '../repositories/table.repository';
import paymentRepository from '../repositories/payment.repository';
import { NotFoundError, ConflictError, ServiceUnavailableError } from '@/utils/errors.util';
import { broadcastQresto } from '../realtime';
import { FeexPayPaymentDTO, CounterPaymentDTO } from '../validators/payment.validator';

const QRESTO_CALLBACK_PREFIX = 'qresto:';
const POLL_INTERVAL_MS = 2500;
const POLL_ATTEMPTS = 8; // ~20s d'attente synchrone avant de laisser la main au webhook/à la réconciliation

const OPERATOR_TO_NETWORK: Record<string, string> = {
  mtn_momo: 'MTN',
  moov_money: 'MOOV',
  celtiis_cash: 'CELTIIS',
};

interface OrderItemSnapshot {
  dishId: string;
  dishName: string;
  unitPriceFcfa: number;
  quantity: number;
}

async function requireRestaurant(slug: string) {
  const restaurant = await restaurantRepository.findBySlug(slug);
  if (!restaurant) throw new NotFoundError('Restaurant introuvable.', 'RESTAURANT_NOT_FOUND');
  return restaurant;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function emitPaymentCompleted(restaurantId: string, slug: string, tableNumber: number, paymentId: string, sessionId: string) {
  broadcastQresto(restaurantId, {
    type: 'payment.completed',
    restaurantSlug: slug,
    timestamp: new Date().toISOString(),
    payload: { tableNumber, paymentId, sessionId },
  });
}

export class QrestoPaymentService {
  private reconciling = false;

  // Consultation d'une tentative existante : aucun nouvel appel d'encaissement.
  // Le résultat ne divulgue ni numéro de téléphone ni réponse brute de FeexPay.
  async getSessionPaymentStatus(slug: string, sessionId: string) {
    const restaurant = await requireRestaurant(slug);
    const session = await prisma.qrestoTableSession.findFirst({ where: { id: sessionId, restaurantId: restaurant.id } });
    if (!session) throw new NotFoundError('Session introuvable.', 'SESSION_NOT_FOUND');
    let payment = await paymentRepository.findBySessionId(sessionId);
    if (!payment) {
      const pending = await prisma.qrestoPaymentAttempt.findFirst({
        where: { sessionId, status: 'PENDING' }, orderBy: { createdAt: 'desc' },
      });
      if (pending) await this.synchronizeAttempt(pending.id);
      payment = await paymentRepository.findBySessionId(sessionId);
    }
    if (payment) {
      const { phoneNumber: _phoneNumber, ...publicPayment } = payment;
      return { sessionId, status: 'SUCCESS' as const, payment: publicPayment, receipt: await this.buildReceipt(sessionId) };
    }
    // Une anomalie non résolue reste bloquante, même sur une tentative historique.
    const review = await prisma.qrestoPaymentAttempt.findFirst({ where: { sessionId, needsReview: true } });
    if (review) return { sessionId, status: 'REVIEW' as const };
    const latest = await prisma.qrestoPaymentAttempt.findFirst({ where: { sessionId }, orderBy: { createdAt: 'desc' } });
    return { sessionId, status: latest?.status === 'PENDING' ? 'PENDING' as const : latest?.status === 'FAILED' ? 'FAILED' as const : 'NONE' as const };
  }

  // Montant recalculé côté serveur : jamais confiance en un total envoyé par
  // le client. Exclut les tournées annulées (déjà déduites de la note).
  // `client` permet une lecture cohérente SOUS le verrou de la transaction en
  // cours (sinon une tournée ajoutée entre la lecture et l'écriture peut
  // manquer au montant réellement encaissé).
  private async computeBillableItems(
    sessionId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma
  ): Promise<{ items: OrderItemSnapshot[]; subtotalFcfa: number }> {
    const orders = await client.qrestoOrder.findMany({ where: { sessionId }, orderBy: { createdAt: 'asc' } });
    const items: OrderItemSnapshot[] = [];
    let subtotalFcfa = 0;
    for (const order of orders) {
      if (order.status === 'cancelled') continue;
      const orderItems = order.items as unknown as OrderItemSnapshot[];
      for (const item of orderItems) {
        items.push(item);
        subtotalFcfa += item.unitPriceFcfa * item.quantity;
      }
    }
    return { items, subtotalFcfa };
  }

  private async buildReceipt(sessionId: string) {
    const payment = await paymentRepository.findBySessionId(sessionId);
    if (!payment) throw new NotFoundError('Aucun paiement associé à cette session.', 'PAYMENT_NOT_FOUND');
    const restaurant = await restaurantRepository.findById(payment.restaurantId);
    const { items } = await this.computeBillableItems(sessionId);
    return {
      reference: payment.reference,
      restaurantName: restaurant?.name ?? '',
      tableNumber: payment.tableNumber,
      items,
      subtotalFcfa: payment.subtotalFcfa,
      tipFcfa: payment.tipFcfa,
      totalFcfa: payment.totalFcfa,
      channel: payment.channel,
      operator: payment.operator ?? undefined,
      paidAt: payment.paidAt,
    };
  }

  async getReceiptForSession(slug: string, sessionId: string) {
    const restaurant = await requireRestaurant(slug);
    const payment = await paymentRepository.findBySessionId(sessionId);
    // Le reçu d'une session doit appartenir au restaurant du slug demandé —
    // sinon n'importe quel sessionId valide, même d'un autre restaurant,
    // serait lisible depuis une URL quelconque.
    if (!payment || payment.restaurantId !== restaurant.id) {
      throw new NotFoundError('Aucun paiement associé à cette session.', 'PAYMENT_NOT_FOUND');
    }
    return this.buildReceipt(sessionId);
  }

  async getDailyPayments(slug: string, date?: string) {
    const restaurant = await requireRestaurant(slug);
    // Fuseau du restaurant (Afrique de l'Ouest, UTC+1 fixe, pas d'heure d'été).
    const day = date ?? new Date(Date.now() + 3600000).toISOString().slice(0, 10);
    const start = new Date(`${day}T00:00:00.000+01:00`);
    const end = new Date(start.getTime() + 24 * 3600000);
    return paymentRepository.listDaily(restaurant.id, start, end);
  }

  async payWithFeexPay(slug: string, tableNumber: number, data: FeexPayPaymentDTO) {
    const restaurant = await requireRestaurant(slug);
    const table = await tableRepository.findByNumber(restaurant.id, tableNumber);
    if (!table) throw new NotFoundError('Table introuvable.', 'TABLE_NOT_FOUND');

    const attemptId = randomUUID();
    const callbackInfo = `${QRESTO_CALLBACK_PREFIX}${attemptId}`;

    // Tout est relu et décidé SOUS le même verrou : statut de la table, session
    // active, tentative déjà en cours, ET le sous-total (une tournée ajoutée ou
    // un encaissement caisse juste avant ce verrou ne doivent jamais être
    // manqués par une lecture faite plus tôt, hors transaction).
    const { attempt, totalFcfa, sessionId } = await prisma.$transaction(async (tx) => {
      await tableRepository.lockTable(tx, table.id);
      const current = await tx.qrestoTable.findUniqueOrThrow({ where: { id: table.id } });
      if (current.status !== 'occupied' && current.status !== 'bill_requested') {
        throw new ConflictError('Cette table n\'a pas de note ouverte à encaisser.', 'NO_BILLABLE_SESSION');
      }
      const sessionId = current.activeSessionId;
      if (!sessionId) throw new ConflictError('Aucune session active sur cette table.', 'NO_BILLABLE_SESSION');
      if (data.sessionId && data.sessionId !== sessionId) {
        throw new ConflictError('La session de cette table a changé. Rechargez la note.', 'SESSION_CHANGED');
      }

      const pendingAttempt = await paymentRepository.findPendingAttemptBySession(sessionId, tx);
      if (pendingAttempt) {
        throw new ConflictError(
          'Un paiement Mobile Money est déjà en cours pour cette table.',
          'PAYMENT_ATTEMPT_IN_PROGRESS'
        );
      }
      const { subtotalFcfa } = await this.computeBillableItems(sessionId, tx);
      if (subtotalFcfa <= 0) {
        throw new ConflictError('Aucune tournée active à encaisser sur cette table.', 'NOTHING_TO_BILL');
      }
      const totalFcfa = subtotalFcfa + data.tipFcfa;
      const attempt = await paymentRepository.createAttempt(tx, {
        id: attemptId,
        restaurantId: restaurant.id,
        sessionId,
        callbackInfo,
        requestedSubtotalFcfa: subtotalFcfa,
        requestedTipFcfa: data.tipFcfa,
      });
      return { attempt, totalFcfa, sessionId };
    });

    // Une fois le paiement déclaré en cours, bloquer les nouvelles tournées
    // sur cette session évite qu'une addition commencée à T0 soit encaissée
    // alors que du contenu a été ajouté après coup (order.service.ts).

    const localPhone = normalizePaymentPhone(data.phoneNumber.replace(/^\+/, ''));
    const network = resolveNetwork(OPERATOR_TO_NETWORK[data.operator]);

    let reference: string;
    try {
      const initiation = await feexPayService.requestToPay(network, {
        phoneNumber: localPhone,
        amount: totalFcfa,
        description: sanitizeMotif(`Addition table ${tableNumber}`),
        callback_info: callbackInfo,
      });
      reference = initiation.reference;
      await paymentRepository.updateAttempt(attempt.id, {
        reference,
        gatewayResponse: initiation as unknown as Prisma.InputJsonValue,
      });
    } catch (error) {
      // Un rejet CERTAIN (ex. numéro invalide, opérateur indisponible) peut
      // être marqué FAILED tout de suite. Un résultat AMBIGU (timeout, 5xx)
      // ne doit jamais l'être : l'argent a pu partir malgré la réponse perdue.
      // La tentative reste PENDING sans référence — elle continue de bloquer
      // la caisse, et la réconciliation ira retrouver la trace via l'historique
      // FeexPay (findReference), jamais via un nouvel appel à requestToPay.
      if (error instanceof FeexPayRequestError && error.definitelyRejected) {
        await paymentRepository.markFailedIfPending(attempt.id, {});
      }
      throw error;
    }

    // Attente synchrone courte : FeexPay confirme en général en quelques
    // secondes. Si rien n'arrive, le webhook ou la réconciliation finaliseront
    // plus tard — jamais de nouvel appel à requestToPay ici (double débit).
    for (let i = 0; i < POLL_ATTEMPTS; i++) {
      await sleep(POLL_INTERVAL_MS);
      let remote: DepositStatusResponse;
      try {
        remote = await feexPayService.getDepositStatus(reference);
      } catch {
        continue;
      }
      if (remote.status === 'SUCCESSFUL') {
        const result = await this.finalize(attempt.id, remote, reference);
        if (result) return result;
        break;
      }
      if (remote.status === 'FAILED') {
        await paymentRepository.markFailedIfPending(attempt.id, { gatewayResponse: remote as unknown as Prisma.InputJsonValue });
        throw new ConflictError('Le paiement Mobile Money a été refusé ou annulé.', 'PAYMENT_REJECTED');
      }
    }
    throw new ServiceUnavailableError(
      'Confirmation en attente. Vérifiez votre téléphone, le paiement sera validé automatiquement dès réception.',
      'PAYMENT_PENDING_CONFIRMATION'
    );
  }

  async markPaidAtCounter(slug: string, tableNumber: number, data: CounterPaymentDTO) {
    const restaurant = await requireRestaurant(slug);
    const table = await tableRepository.findByNumber(restaurant.id, tableNumber);
    if (!table) throw new NotFoundError('Table introuvable.', 'TABLE_NOT_FOUND');

    const { payment, sessionId: paidSessionId } = await prisma.$transaction(async (tx) => {
      await tableRepository.lockTable(tx, table.id);
      const current = await tx.qrestoTable.findUniqueOrThrow({ where: { id: table.id } });
      if (current.status === 'paid') {
        throw new ConflictError('Cette table est déjà payée.', 'TABLE_ALREADY_PAID');
      }
      if (current.status !== 'occupied' && current.status !== 'bill_requested') {
        throw new ConflictError('Cette table n\'a pas de note ouverte à encaisser.', 'NO_BILLABLE_SESSION');
      }
      const sessionId = current.activeSessionId;
      if (!sessionId) throw new ConflictError('Aucune session active sur cette table.', 'NO_BILLABLE_SESSION');

      // Un résultat FeexPay incertain bloque l'encaissement en caisse tant qu'il
      // n'est pas clarifié : vérifié SOUS le même verrou que l'écriture qui
      // suit, jamais juste avant (une tentative pourrait se glisser entre les deux).
      const pendingAttempt = await paymentRepository.findPendingAttemptBySession(sessionId, tx);
      if (pendingAttempt) {
        throw new ConflictError(
          'Un paiement Mobile Money est en cours pour cette table : vérifiez son statut avant d\'encaisser en caisse.',
          'PAYMENT_ATTEMPT_IN_PROGRESS'
        );
      }
      // Sous-total relu SOUS le verrou : une tournée ajoutée juste avant ne
      // doit jamais manquer au montant réellement encaissé.
      const { subtotalFcfa } = await this.computeBillableItems(sessionId, tx);
      if (subtotalFcfa <= 0) {
        throw new ConflictError('Aucune tournée active à encaisser sur cette table.', 'NOTHING_TO_BILL');
      }
      const totalFcfa = subtotalFcfa + data.tipFcfa;
      const created = await paymentRepository.createPayment(tx, {
        sessionId,
        restaurantId: restaurant.id,
        tableNumber,
        reference: `JQR-${randomUUID().slice(0, 8).toUpperCase()}`,
        channel: data.method,
        subtotalFcfa,
        tipFcfa: data.tipFcfa,
        totalFcfa,
      });
      await tableRepository.updateSession(tx, sessionId, { status: 'paid' });
      await tableRepository.updateTable(tx, table.id, { status: 'paid' });
      return { payment: created, sessionId };
    });

    emitPaymentCompleted(restaurant.id, slug, tableNumber, payment.id, paidSessionId);
    const receipt = await this.buildReceipt(paidSessionId);
    return { payment, receipt };
  }

  // Finalise une tentative une fois le statut FeexPay vérifié auprès de
  // l'API (jamais depuis le corps d'un webhook seul). Un succès redondant est
  // ignoré ; un échec contredit par FeexPay est signalé sous verrou.
  // `expectedReference` est la référence indépendamment vérifiée (celle qui a
  // servi à interroger getDepositStatus) : si attempt.reference est encore
  // vide (webhook arrivé avant notre propre écriture), on la rattache ici
  // plutôt que de traiter ce vide comme une incohérence.
  private async finalize(attemptId: string, remote: DepositStatusResponse, expectedReference: string) {
    const attempt = await prisma.qrestoPaymentAttempt.findUniqueOrThrow({ where: { id: attemptId } });
    if (attempt.status === 'SUCCESS') return null;
    if (remote.reference !== expectedReference || (attempt.reference && attempt.reference !== expectedReference)) {
      // Incohérence : ne jamais acter, signaler pour vérification manuelle
      // (jamais conclure un échec sans preuve, juste le rendre visible).
      await paymentRepository.updateAttempt(attempt.id, {
        needsReview: true,
        reviewReason: 'GATEWAY_DATA_MISMATCH',
        lastCheckedAt: new Date(),
      });
      return null;
    }

    // La session est toujours retrouvable par son propre tableNumber (jamais
    // via le pointeur table.activeSessionId, qui disparaît dès que la table
    // est libérée ou réattribuée à une nouvelle session).
    const session = await prisma.qrestoTableSession.findUniqueOrThrow({ where: { id: attempt.sessionId } });
    // Montants figés à l'initiation de la tentative, jamais recalculés ici :
    // une tournée annulée pendant que le paiement était en vol ne doit jamais
    // faire dériver le sous-total/pourboire actés.
    const expectedTotal = attempt.requestedSubtotalFcfa + attempt.requestedTipFcfa;
    if (remote.amount === undefined || Math.round(remote.amount) !== expectedTotal) {
      // FeexPay confirme un montant différent de celui demandé (ou absent) :
      // anomalie, on n'acte rien et on signale pour vérification.
      await paymentRepository.updateAttempt(attempt.id, {
        needsReview: true,
        reviewReason: 'AMOUNT_MISMATCH',
        lastCheckedAt: new Date(),
      });
      return null;
    }

    const table = await tableRepository.findByNumber(attempt.restaurantId, session.tableNumber);

    const result = await prisma.$transaction(async (tx) => {
      if (table) await tableRepository.lockTable(tx, table.id);

      // Sérialise aussi les écritures FAILED (webhook, polling et cron), même
      // lorsque la table historique n'existe plus. Toujours table puis tentative.
      await tx.$queryRaw`SELECT id FROM qresto_payment_attempts WHERE id = ${attemptId}::uuid FOR UPDATE`;
      const currentAttempt = await tx.qrestoPaymentAttempt.findUniqueOrThrow({ where: { id: attemptId } });
      if (currentAttempt.status === 'SUCCESS') return null;
      if (currentAttempt.reference && currentAttempt.reference !== expectedReference) {
        await tx.qrestoPaymentAttempt.update({
          where: { id: attemptId },
          data: { needsReview: true, reviewReason: 'GATEWAY_DATA_MISMATCH' },
        });
        return null;
      }
      if (currentAttempt.status === 'FAILED') {
        await tx.qrestoPaymentAttempt.update({
          where: { id: attemptId },
          data: {
            needsReview: true,
            reviewReason: 'LATE_SUCCESS_AFTER_FAILURE',
            gatewayResponse: remote as unknown as Prisma.InputJsonValue,
          },
        });
        return null;
      }

      const currentTable = table
        ? await tx.qrestoTable.findUnique({ where: { id: table.id } })
        : null;

      const claimed = await tx.qrestoPaymentAttempt.updateMany({
        where: { id: attemptId, status: 'PENDING' },
        data: {
          status: 'SUCCESS',
          reference: expectedReference,
          gatewayResponse: remote as unknown as Prisma.InputJsonValue,
        },
      });
      if (claimed.count !== 1) return null;

      // Déjà payée (par ce canal ou un autre) entre-temps, qu'elle soit encore
      // la session active de la table ou non : l'argent est réellement arrivé
      // deux fois, incident financier réel, jamais silencieux — remboursement
      // à décider manuellement.
      const existingPayment = await tx.qrestoPayment.findUnique({ where: { sessionId: attempt.sessionId } });
      if (existingPayment) {
        await tx.qrestoPaymentAttempt.update({
          where: { id: attemptId },
          data: { needsReview: true, reviewReason: 'PAID_TWICE_REFUND_NEEDED' },
        });
        return null;
      }

      const payment = await paymentRepository.createPayment(tx, {
        sessionId: attempt.sessionId,
        restaurantId: attempt.restaurantId,
        tableNumber: session.tableNumber,
        reference: expectedReference,
        channel: 'feexpay',
        subtotalFcfa: attempt.requestedSubtotalFcfa,
        tipFcfa: attempt.requestedTipFcfa,
        totalFcfa: expectedTotal,
      });

      // La table a-t-elle déjà été libérée ou réattribuée à une autre session
      // depuis ? Un versement arrivé réellement après coup est conservé (le
      // paiement existe, l'argent est bien là) mais on ne touche jamais le
      // statut d'une table/session qui ne correspond plus à cette addition —
      // ça pourrait perturber le client suivant installé à cette table.
      const isStillActiveSession = !!currentTable && currentTable.activeSessionId === attempt.sessionId;
      if (!isStillActiveSession) {
        await tx.qrestoPaymentAttempt.update({
          where: { id: attemptId },
          data: { needsReview: true, reviewReason: 'LATE_SUCCESS_AFTER_RELEASE' },
        });
        return { payment, broadcast: false };
      }

      await tableRepository.updateSession(tx, attempt.sessionId, { status: 'paid' });
      await tableRepository.updateTable(tx, currentTable!.id, { status: 'paid' });
      return { payment, broadcast: true };
    });

    if (!result) return null;
    if (result.broadcast) {
      const restaurant = await restaurantRepository.findById(attempt.restaurantId);
      if (restaurant) {
        emitPaymentCompleted(restaurant.id, restaurant.slug, session.tableNumber, result.payment.id, attempt.sessionId);
      }
    }
    const receipt = await this.buildReceipt(attempt.sessionId);
    return { payment: result.payment, receipt };
  }

  // Reprend les tentatives encore PENDING qu'aucun webhook n'a résolues —
  // même principe que payment.service.ts (Juna Eats) : jamais de nouvel appel
  // à requestToPay, uniquement relecture de statut, jamais de conclusion
  // d'échec sans preuve (signalement pour vérification à la place).
  private async synchronizeAttempt(attemptId: string) {
    const attempt = await prisma.qrestoPaymentAttempt.findUniqueOrThrow({ where: { id: attemptId } });
    if (attempt.status !== 'PENDING') return;
    await paymentRepository.updateAttempt(attemptId, { lastCheckedAt: new Date() });

    let reference = attempt.reference;
    if (!reference) {
      reference = await feexPayService.findReference(attempt.callbackInfo, attempt.createdAt);
      if (!reference) {
        if (Date.now() - attempt.createdAt.getTime() > 10 * 60000) {
          await paymentRepository.updateAttempt(attemptId, {
            needsReview: true,
            reviewReason: 'INITIATION_OUTCOME_UNKNOWN',
          });
        }
        return;
      }
      await paymentRepository.updateAttempt(attemptId, { reference });
    }

    const remote = await feexPayService.getDepositStatus(reference);
    if (remote.reference !== reference) {
      await paymentRepository.updateAttempt(attemptId, {
        needsReview: true,
        reviewReason: 'GATEWAY_DATA_MISMATCH',
      });
      return;
    }
    if (remote.status === 'FAILED') {
      await paymentRepository.markFailedIfPending(attemptId, {
        gatewayResponse: remote as unknown as Prisma.InputJsonValue,
      });
      return;
    }
    if (remote.status === 'SUCCESSFUL') {
      await this.finalize(attemptId, remote, reference);
    }
  }

  async reconcilePendingAttempts(limit = 50) {
    if (this.reconciling) return;
    this.reconciling = true;
    try {
      const attempts = await prisma.qrestoPaymentAttempt.findMany({
        where: {
          status: 'PENDING',
          createdAt: { lte: new Date(Date.now() - 60000) },
          OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lte: new Date(Date.now() - 60000) } }],
        },
        orderBy: [{ lastCheckedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
        take: limit,
      });
      for (let i = 0; i < attempts.length; i += 5) {
        await Promise.all(
          attempts.slice(i, i + 5).map((a) =>
            this.synchronizeAttempt(a.id).catch((error) =>
              console.warn('[QResto] Reconciliation deferred for attempt %s: %s', a.id, error instanceof Error ? error.message : 'unknown error')
            )
          )
        );
      }
    } finally {
      this.reconciling = false;
    }
  }

  // Appelé par l'aiguilleur du webhook partagé une fois qu'il a déterminé que
  // la référence appartient à QResto. callback_info n'est qu'un indice de
  // routage : on revérifie toujours le montant/statut auprès de FeexPay.
  async handleWebhook(payload: FeexPayWebhook) {
    const known = await paymentRepository.findAttemptByReference(payload.reference);
    const hint = callbackValue(payload.callback_info);
    const candidate =
      known ??
      (hint && hint.startsWith(QRESTO_CALLBACK_PREFIX)
        ? await paymentRepository.findAttemptByCallbackInfo(hint)
        : null);
    if (!candidate) {
      throw new NotFoundError('Tentative de paiement QResto introuvable.', 'QRESTO_PAYMENT_ATTEMPT_NOT_FOUND');
    }
    // Déjà acté avec succès : confirmation redondante, rien à refaire (idempotence).
    if (candidate.status === 'SUCCESS') return { received: true };

    const remote = await feexPayService.getDepositStatus(payload.reference);
    if (remote.reference !== payload.reference) {
      return { received: true }; // incohérence manifeste, ignorée sans acter de paiement
    }
    // Rattachement vérifié : si la tentative a été trouvée via callback_info
    // (reference encore vide en base), on exige que la réponse AUTHENTIFIÉE de
    // FeexPay (pas le corps du webhook) porte bien le même callback_info —
    // jamais de confiance dans une correspondance locale seule.
    if (!known && callbackValue(remote.callback_info) !== candidate.callbackInfo) {
      return { received: true };
    }
    if (remote.status !== 'SUCCESSFUL' && remote.status !== 'FAILED') {
      return { received: true };
    }
    if (remote.status === 'FAILED') {
      // Déjà FAILED : une relecture obsolète ne doit jamais réécrire sans
      // condition (markFailedIfPending est un no-op si le statut a bougé).
      await paymentRepository.markFailedIfPending(candidate.id, {
        reference: remote.reference,
        gatewayResponse: remote as unknown as Prisma.InputJsonValue,
      });
      return { received: true };
    }
    // remote.status === 'SUCCESSFUL' à partir d'ici.
    // La finalisation relit le statut sous verrou : un FAILED peut apparaître
    // pendant la requête FeexPay, même si candidate était encore PENDING.
    await this.finalize(candidate.id, remote, payload.reference);
    return { received: true };
  }
}

export default new QrestoPaymentService();
