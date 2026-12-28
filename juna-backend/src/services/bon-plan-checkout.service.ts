import prisma from '@/config/database';
import { Prisma } from '@prisma/client';
import { ConflictError, NotFoundError } from '@/utils/errors.util';
import { resolveBonPlanComposition, ResolvedBonPlanComposition } from '@/utils/bon-plan-pricing.util';
import type { CreateBonPlanCheckoutDTO } from '@/validators/bon-plan.validator';

export async function lockBonPlanCheckout(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT "id" FROM "bon_plan_checkouts" WHERE "id" = ${id}::uuid FOR UPDATE`;
  const checkout = await tx.bonPlanCheckout.findUnique({ where: { id } });
  if (!checkout) throw new NotFoundError('Achat Bons plans introuvable', 'BON_PLAN_CHECKOUT_NOT_FOUND');
  return checkout;
}

interface StoredComposition {
  providerId: string;
  deliveryMethod: string;
  deliveryAddress: string | null;
  deliveryCity: string | null;
  pickupLocation: string | null;
  note: string | null;
  linesSnapshot: Prisma.JsonValue;
}

// jsonb ne garantit pas l'ordre des clés au retour (Postgres recanonicalise
// le stockage) : comparer champ à champ, jamais via JSON.stringify brut.
function sameLines(resolvedLines: ResolvedBonPlanComposition['lines'], storedLines: Prisma.JsonValue): boolean {
  if (!Array.isArray(storedLines) || storedLines.length !== resolvedLines.length) return false;
  return resolvedLines.every((line, index) => {
    const stored = storedLines[index] as Record<string, unknown> | null;
    return (
      !!stored &&
      stored.role === line.role &&
      stored.mealId === line.mealId &&
      stored.priceMode === line.priceMode &&
      stored.pricingId === line.pricingId &&
      stored.unitPrice === line.unitPrice &&
      stored.quantity === line.quantity
    );
  });
}

// Comparaison normalisée, y compris variante, montant libre, quantités,
// réception et note (§6) — jamais une comparaison partielle.
function sameComposition(resolved: ResolvedBonPlanComposition, existing: StoredComposition): boolean {
  return (
    resolved.providerId === existing.providerId &&
    resolved.deliveryMethod === existing.deliveryMethod &&
    resolved.deliveryAddress === existing.deliveryAddress &&
    resolved.deliveryCity === existing.deliveryCity &&
    resolved.pickupLocation === existing.pickupLocation &&
    resolved.note === existing.note &&
    sameLines(resolved.lines, existing.linesSnapshot)
  );
}

function assertSameRequest(
  userId: string,
  resolved: ResolvedBonPlanComposition,
  existing: StoredComposition & { userId: string }
) {
  if (existing.userId !== userId || !sameComposition(resolved, existing)) {
    throw new ConflictError(
      'Ce jeton de requête correspond à une commande différente.',
      'BON_PLAN_CHECKOUT_REQUEST_CONFLICT'
    );
  }
}

export class BonPlanCheckoutService {
  // Réserve uniquement l'intention immuable — aucun appel FeexPay ici (§6
  // étape 4, même principe que juna-checkout.service.ts).
  async prepare(userId: string, data: CreateBonPlanCheckoutDTO) {
    const existing = await prisma.bonPlanCheckout.findUnique({
      where: { clientRequestId: data.clientRequestId },
    });
    if (existing) {
      const resolved = await resolveBonPlanComposition(data);
      assertSameRequest(userId, resolved, existing);
      return existing;
    }

    const resolved = await resolveBonPlanComposition(data);
    try {
      return await prisma.$transaction(async (tx) => {
        // Une reprise concurrente a pu créer le checkout pendant la résolution ci-dessus.
        const retry = await tx.bonPlanCheckout.findUnique({
          where: { clientRequestId: data.clientRequestId },
        });
        if (retry) {
          assertSameRequest(userId, resolved, retry);
          return retry;
        }
        return tx.bonPlanCheckout.create({
          data: {
            userId,
            providerId: resolved.providerId,
            clientRequestId: data.clientRequestId,
            totalAmount: resolved.totalAmount,
            commissionAmount: resolved.commissionAmount,
            netAmount: resolved.netAmount,
            deliveryMethod: resolved.deliveryMethod,
            deliveryAddress: resolved.deliveryAddress,
            deliveryCity: resolved.deliveryCity,
            pickupLocation: resolved.pickupLocation,
            note: resolved.note,
            linesSnapshot: resolved.lines as unknown as Prisma.InputJsonArray,
          },
        });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const retry = await prisma.bonPlanCheckout.findUnique({
          where: { clientRequestId: data.clientRequestId },
        });
        if (retry) {
          assertSameRequest(userId, resolved, retry);
          return retry;
        }
      }
      throw error;
    }
  }
}

export default new BonPlanCheckoutService();
