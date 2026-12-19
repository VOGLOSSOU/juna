import prisma from '@/config/database';
import { Prisma, QrestoPaymentAttemptStatus } from '@prisma/client';

type Client = Prisma.TransactionClient | typeof prisma;

export class QrestoPaymentRepository {
  findAttemptByReference(reference: string) {
    return prisma.qrestoPaymentAttempt.findUnique({ where: { reference } });
  }
  // Passer `tx` permet de vérifier l'absence de tentative en attente SOUS le
  // même verrou que l'écriture qui suit — sinon le contrôle n'est qu'indicatif.
  findPendingAttemptBySession(sessionId: string, client: Client = prisma) {
    return client.qrestoPaymentAttempt.findFirst({
      where: { sessionId, OR: [{ status: 'PENDING' as QrestoPaymentAttemptStatus }, { needsReview: true }] },
      orderBy: { createdAt: 'desc' },
    });
  }
  findAttemptByCallbackInfo(callbackInfo: string) {
    return prisma.qrestoPaymentAttempt.findFirst({
      where: { callbackInfo, reference: null, status: 'PENDING' as QrestoPaymentAttemptStatus },
    });
  }
  createAttempt(
    tx: Prisma.TransactionClient,
    data: {
      id: string;
      restaurantId: string;
      sessionId: string;
      callbackInfo: string;
      requestedSubtotalFcfa: number;
      requestedTipFcfa: number;
    }
  ) {
    return tx.qrestoPaymentAttempt.create({ data });
  }
  updateAttempt(attemptId: string, data: Prisma.QrestoPaymentAttemptUpdateInput) {
    return prisma.qrestoPaymentAttempt.update({ where: { id: attemptId }, data });
  }
  // Transition conditionnelle : un passage à FAILED ne doit jamais écraser un
  // SUCCESS déjà acté ailleurs entre-temps (réponse obsolète, webhook rejoué,
  // course avec la réconciliation...). Retourne true si la transition a eu lieu.
  async markFailedIfPending(
    attemptId: string,
    data: { reference?: string; gatewayResponse?: Prisma.InputJsonValue }
  ): Promise<boolean> {
    const result = await prisma.qrestoPaymentAttempt.updateMany({
      where: { id: attemptId, status: 'PENDING' },
      data: { status: 'FAILED', ...data },
    });
    return result.count === 1;
  }

  createPayment(
    tx: Prisma.TransactionClient,
    data: {
      sessionId: string;
      restaurantId: string;
      tableNumber: number;
      reference: string;
      channel: 'feexpay' | 'cash' | 'tpe';
      operator?: string;
      phoneNumber?: string;
      subtotalFcfa: number;
      tipFcfa: number;
      totalFcfa: number;
    }
  ) {
    return tx.qrestoPayment.create({ data });
  }
  findBySessionId(sessionId: string) {
    return prisma.qrestoPayment.findUnique({ where: { sessionId } });
  }
  listDaily(restaurantId: string, start: Date, end: Date) {
    return prisma.qrestoPayment.findMany({
      where: { restaurantId, paidAt: { gte: start, lt: end } },
      orderBy: { paidAt: 'desc' },
    });
  }
}

export default new QrestoPaymentRepository();
