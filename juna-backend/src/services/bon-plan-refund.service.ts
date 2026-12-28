import { BonPlanOrderStatus, BonPlanRefundStatus, Prisma } from '@prisma/client';
import prisma from '@/config/database';
import { ConflictError, NotFoundError, ValidationError } from '@/utils/errors.util';
import { lockBonPlanOrder } from './bon-plan-order.service';
import { enqueueBonPlanRefund } from './bon-plan-event.service';
import type { OpenBonPlanRefundDTO, ConfirmBonPlanRefundDTO } from '@/validators/bon-plan.validator';

const REFUNDABLE_STATUSES: BonPlanOrderStatus[] = [
  BonPlanOrderStatus.PAID,
  BonPlanOrderStatus.ACCEPTED,
  BonPlanOrderStatus.COMPLETED,
];

export class BonPlanRefundService {
  // Verrouille le lot de règlement associé à la commande, s'il existe, et
  // refuse la suite si l'argent est déjà parti ou si son sort est incertain
  // — seul un lot FAILED (argent jamais transféré) laisse passer. Le système
  // ne sait pas retirer une commande d'un lot déjà constitué : au-delà de
  // FAILED, c'est une résolution manuelle, jamais un remboursement silencieux
  // pendant qu'un versement est déjà réussi ou en cours.
  private async assertSettlementNotEngaged(tx: Prisma.TransactionClient, orderId: string) {
    const payoutOrder = await tx.bonPlanPayoutOrder.findUnique({ where: { orderId } });
    if (!payoutOrder) return;
    await tx.$queryRaw`SELECT "id" FROM "bon_plan_payouts" WHERE "id" = ${payoutOrder.payoutId}::uuid FOR UPDATE`;
    const payout = await tx.bonPlanPayout.findUniqueOrThrow({ where: { id: payoutOrder.payoutId } });
    if (payout.status !== 'FAILED') {
      throw new ConflictError(
        'Le règlement de cette commande est déjà versé ou en cours au restaurant : une résolution manuelle est requise avant tout remboursement.',
        'BON_PLAN_ORDER_SETTLEMENT_REQUIRES_MANUAL_REVIEW'
      );
    }
  }

  // Pour une commande payée en dehors du refus automatique (ex. réclamation
  // sur une commande déjà reçue) — §8/§9. Un refus ouvre déjà son propre
  // dossier automatiquement (bon-plan-order.service.ts), jamais ici.
  async open(orderId: string, data: OpenBonPlanRefundDTO) {
    return prisma.$transaction(async (tx) => {
      const order = await lockBonPlanOrder(tx, orderId);
      const existing = await tx.bonPlanRefund.findUnique({ where: { orderId } });
      if (existing) {
        throw new ConflictError('Un dossier de remboursement existe déjà pour cette commande.', 'BON_PLAN_REFUND_ALREADY_EXISTS');
      }
      if (!REFUNDABLE_STATUSES.includes(order.status)) {
        throw new ValidationError(
          "Cette commande ne peut pas faire l'objet d'un remboursement dans son état actuel.",
          'BON_PLAN_ORDER_NOT_REFUNDABLE'
        );
      }
      await this.assertSettlementNotEngaged(tx, orderId);
      await tx.bonPlanOrder.update({
        where: { id: orderId },
        data: { status: BonPlanOrderStatus.REFUND_PENDING, payoutBlockedAt: order.payoutBlockedAt ?? new Date() },
      });
      return tx.bonPlanRefund.create({ data: { orderId, amount: order.totalAmount, reason: data.reason } });
    });
  }

  async getById(id: string) {
    const refund = await prisma.bonPlanRefund.findUnique({
      where: { id },
      include: { order: { include: { user: { select: { name: true, email: true } } } } },
    });
    if (!refund) throw new NotFoundError('Dossier de remboursement introuvable', 'BON_PLAN_REFUND_NOT_FOUND');
    return refund;
  }

  async listForAdmin(opts: { status?: BonPlanRefundStatus; page?: number; limit?: number } = {}) {
    const page = Math.max(1, opts.page ?? 1);
    const limit = Math.min(50, Math.max(1, opts.limit ?? 20));
    const where: Prisma.BonPlanRefundWhereInput = opts.status ? { status: opts.status } : {};
    const [items, total] = await Promise.all([
      prisma.bonPlanRefund.findMany({
        where,
        include: {
          order: {
            include: {
              user: { select: { name: true, email: true } },
              provider: { select: { businessName: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.bonPlanRefund.count({ where }),
    ]);
    return { items, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
  }

  // Idempotent. Jamais de remboursement partiel en V1 (§9/§12) : le montant
  // confirmé doit toujours correspondre exactement à celui figé à l'ouverture.
  async confirm(id: string, adminActorId: string, data: ConfirmBonPlanRefundDTO) {
    return prisma.$transaction(async (tx) => {
      const initial = await tx.bonPlanRefund.findUnique({ where: { id } });
      if (!initial) throw new NotFoundError('Dossier de remboursement introuvable', 'BON_PLAN_REFUND_NOT_FOUND');
      await lockBonPlanOrder(tx, initial.orderId);
      const refund = await tx.bonPlanRefund.findUniqueOrThrow({ where: { id } });
      if (refund.status === BonPlanRefundStatus.CONFIRMED) return refund;
      await this.assertSettlementNotEngaged(tx, refund.orderId);
      const finalAmount = data.amount ?? refund.amount;
      if (finalAmount !== refund.amount) {
        throw new ValidationError('Le montant doit correspondre exactement au montant dû.', 'BON_PLAN_REFUND_AMOUNT_MISMATCH');
      }
      const confirmed = await tx.bonPlanRefund.update({
        where: { id },
        data: {
          status: BonPlanRefundStatus.CONFIRMED,
          reference: data.reference,
          confirmedAt: new Date(),
          adminActorId,
        },
      });
      await tx.bonPlanOrder.update({ where: { id: refund.orderId }, data: { status: BonPlanOrderStatus.REFUNDED } });
      await enqueueBonPlanRefund(tx, confirmed.id);
      return confirmed;
    });
  }
}

export default new BonPlanRefundService();
