import prisma from '@/config/database';
import { Prisma } from '@prisma/client';
import { ConflictError, NotFoundError } from '@/utils/errors.util';
import { resolveBonPlanComposition } from '@/utils/bon-plan-pricing.util';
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
  totalAmount: number;
}

// Compare la demande brute du client (jamais retarifée) à l'instantané déjà
// figé pour ce jeton — une reprise identique ne doit jamais dépendre du
// catalogue courant : un plat désactivé entre deux appels ne doit pas faire
// échouer le rejeu d'une demande déjà payée (voir revue : la reprise ne doit
// jamais revalider contre l'état courant du catalogue).
//
// La présence de pricingId/freeAmount est exigée selon le priceMode figé,
// jamais seulement « si fourni » : omettre un choix obligatoire (ex. retirer
// pricingId d'une variante) n'est jamais un rejeu identique, c'est une
// demande incomplète — donc une demande différente (voir revue).
function sameRawLines(rawLines: CreateBonPlanCheckoutDTO['lines'], storedLines: Prisma.JsonValue): boolean {
  if (!Array.isArray(storedLines) || storedLines.length !== rawLines.length) return false;
  return rawLines.every((line, index) => {
    const stored = storedLines[index] as Record<string, unknown> | null;
    if (!stored || stored.role !== line.role || stored.mealId !== line.mealId || stored.quantity !== line.quantity) {
      return false;
    }
    switch (stored.priceMode) {
      case 'VARIANT':
        return line.freeAmount === undefined && line.pricingId !== undefined && line.pricingId === stored.pricingId;
      case 'FREE_AMOUNT':
        // Le montant libre choisi a été figé tel quel dans unitPrice à la création.
        return line.pricingId === undefined && line.freeAmount !== undefined && line.freeAmount === stored.unitPrice;
      default:
        return line.pricingId === undefined && line.freeAmount === undefined;
    }
  });
}

function sameRawRequest(
  userId: string,
  data: CreateBonPlanCheckoutDTO,
  existing: StoredComposition & { userId: string }
): boolean {
  return (
    existing.userId === userId &&
    existing.providerId === data.providerId &&
    existing.deliveryMethod === data.deliveryMethod &&
    existing.deliveryAddress === (data.deliveryMethod === 'DELIVERY' ? data.deliveryAddress?.trim() || null : null) &&
    existing.deliveryCity === (data.deliveryMethod === 'DELIVERY' ? data.deliveryCity?.trim() || null : null) &&
    existing.pickupLocation === (data.deliveryMethod === 'PICKUP' ? data.pickupLocation?.trim() || null : null) &&
    existing.note === (data.note?.trim() || null) &&
    sameRawLines(data.lines, existing.linesSnapshot)
  );
}

// Vérifie aussi que le prix figé correspond toujours au dernier devis
// confirmé — y compris pour une reprise après échec, jamais seulement à la
// création : sinon rejouer un jeton après une tentative définitivement
// refusée relancerait un paiement au montant figé sans tenir compte d'un
// nouveau devis (voir revue).
function assertSameRawRequest(
  userId: string,
  data: CreateBonPlanCheckoutDTO,
  existing: StoredComposition & { userId: string }
) {
  if (!sameRawRequest(userId, data, existing)) {
    throw new ConflictError(
      'Ce jeton de requête correspond à une commande différente.',
      'BON_PLAN_CHECKOUT_REQUEST_CONFLICT'
    );
  }
  if (existing.totalAmount !== data.expectedTotalAmount) {
    throw new ConflictError(
      'Le prix de cette commande a changé depuis votre dernier devis. Redemandez un devis avant de continuer.',
      'BON_PLAN_QUOTE_PRICE_CHANGED'
    );
  }
}

export class BonPlanCheckoutService {
  // Réserve uniquement l'intention immuable — aucun appel FeexPay ici (§6
  // étape 4, même principe que juna-checkout.service.ts).
  async prepare(userId: string, data: CreateBonPlanCheckoutDTO) {
    // Une reprise exacte d'une demande déjà enregistrée ne revalide jamais
    // contre le catalogue courant : elle renvoie l'instantané déjà figé.
    const existing = await prisma.bonPlanCheckout.findUnique({
      where: { clientRequestId: data.clientRequestId },
    });
    if (existing) {
      assertSameRawRequest(userId, data, existing);
      return existing;
    }

    const resolved = await resolveBonPlanComposition(data);
    // Le prix a pu changer depuis le dernier devis affiché au client (§6) :
    // jamais débiter un montant qu'il n'a pas vu et explicitement confirmé.
    if (resolved.totalAmount !== data.expectedTotalAmount) {
      throw new ConflictError(
        'Le prix de cette commande a changé depuis votre dernier devis. Redemandez un devis avant de continuer.',
        'BON_PLAN_QUOTE_PRICE_CHANGED'
      );
    }
    try {
      return await prisma.$transaction(async (tx) => {
        // Une reprise concurrente a pu créer le checkout pendant la résolution ci-dessus.
        const retry = await tx.bonPlanCheckout.findUnique({
          where: { clientRequestId: data.clientRequestId },
        });
        if (retry) {
          assertSameRawRequest(userId, data, retry);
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
          assertSameRawRequest(userId, data, retry);
          return retry;
        }
      }
      throw error;
    }
  }
}

export default new BonPlanCheckoutService();
