import prisma from '@/config/database';
import { Prisma } from '@prisma/client';
import { ConflictError, NotFoundError, ValidationError } from '@/utils/errors.util';
import { assertJunaOfferPublishable, lockJunaOffer } from './juna-offer.service';

function assertSameRequest(checkout: { userId: string; offerId: string }, userId: string, offerId: string) {
  if (checkout.userId !== userId || checkout.offerId !== offerId) {
    throw new ConflictError('Ce jeton de requête ne correspond pas à cet achat.', 'JUNA_CHECKOUT_REQUEST_CONFLICT');
  }
}

export async function lockJunaCheckout(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT "id" FROM "juna_checkouts" WHERE "id" = ${id}::uuid FOR UPDATE`;
  const checkout = await tx.junaCheckout.findUnique({ where: { id } });
  if (!checkout) throw new NotFoundError('Achat Juna introuvable', 'JUNA_CHECKOUT_NOT_FOUND');
  return checkout;
}

export class JunaCheckoutService {
  // Prepares local immutable rights only. No payment, pass issuance or gateway call.
  // The future purchase service must use this intent before contacting FeexPay.
  async prepare(userId: string, offerId: string, clientRequestId: string) {
    const existing = await prisma.junaCheckout.findUnique({ where: { clientRequestId } });
    if (existing) {
      assertSameRequest(existing, userId, offerId);
      if (!existing.itemsSnapshot) throw new ConflictError('Cet achat doit être vérifié avant reprise.', 'JUNA_CHECKOUT_SNAPSHOT_MISSING');
      return existing;
    }
    try {
      return await prisma.$transaction(async tx => {
        const offer = await lockJunaOffer(tx, offerId);
        // Recheck after locking: concurrent retries must return the original terms.
        const retry = await tx.junaCheckout.findUnique({ where: { clientRequestId } });
        if (retry) { assertSameRequest(retry, userId, offerId); return retry; }
        if (!offer.isActive) throw new ValidationError('Cette offre n’est pas publiée.', 'JUNA_OFFER_UNAVAILABLE');
        assertJunaOfferPublishable(offer);
        const itemsSnapshot = offer.items.map(({ meal }) => ({
          mealId: meal.id,
          providerId: meal.provider.id,
          providerName: meal.provider.businessName,
          name: meal.name,
          description: meal.description,
          imageUrl: meal.imageUrl,
          includedItems: meal.includedItems,
          // Informational only; future orders must re-read the current restaurant price.
          priceAtCheckout: meal.price,
        })) as Prisma.InputJsonArray;
        return tx.junaCheckout.create({ data: {
          userId, offerId, clientRequestId,
          amount: offer.price,
          mealsIncludedSnapshot: offer.mealsIncluded,
          bonusMealsSnapshot: offer.bonusMeals,
          validityDaysSnapshot: offer.validityDays,
          offerNameSnapshot: offer.name,
          mealTypeSnapshot: offer.mealType,
          itemsSnapshot,
        } });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const retry = await prisma.junaCheckout.findUnique({ where: { clientRequestId } });
        if (retry) { assertSameRequest(retry, userId, offerId); return retry; }
      }
      throw error;
    }
  }
}

export default new JunaCheckoutService();
