import prisma from '@/config/database';
import { Prisma } from '@prisma/client';
import junaOfferRepository, { OFFER_WITH_ITEMS } from '@/repositories/juna-offer.repository';
import { NotFoundError, ConflictError, ValidationError } from '@/utils/errors.util';
import type { CreateJunaOfferDTO, UpdateJunaOfferDTO } from '@/validators/juna.validator';

type Offer = Prisma.JunaOfferGetPayload<{ include: typeof OFFER_WITH_ITEMS }>;
type OfferMeal = Offer['items'][number]['meal'];

export function assertJunaMealEligible(meal: OfferMeal, mealType: string) {
  if (!meal.isActive || meal.provider.status !== 'APPROVED') {
    throw new ValidationError('Le plat et son restaurant doivent être disponibles et approuvés.', 'JUNA_MEAL_UNAVAILABLE');
  }
  // V1: a price range or a base "from" price is not an agreed final meal price.
  if (meal.priceType !== 'FIXED' || !Number.isSafeInteger(meal.price) || meal.price <= 0) {
    throw new ValidationError('Ce plat doit avoir un prix final fixe en francs XOF.', 'JUNA_MEAL_PRICE_UNDETERMINED');
  }
  if (meal.mealType !== mealType) {
    throw new ValidationError('Le type du plat doit correspondre au déjeuner ou dîner de l’offre.', 'JUNA_MEAL_TYPE_MISMATCH');
  }
}

export function assertJunaOfferPublishable(offer: Offer, mealType = offer.mealType) {
  if (!offer.items.length) {
    throw new ValidationError('Ajoutez au moins un plat avant de publier cette offre.', 'JUNA_OFFER_EMPTY');
  }
  for (const item of offer.items) assertJunaMealEligible(item.meal, mealType);
}

export async function lockJunaOffer(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT "id" FROM "juna_offers" WHERE "id" = ${id}::uuid FOR UPDATE`;
  const offer = await tx.junaOffer.findUnique({ where: { id }, include: OFFER_WITH_ITEMS });
  if (!offer) throw new NotFoundError('Offre Juna introuvable', 'JUNA_OFFER_NOT_FOUND');
  return offer;
}

export class JunaOfferService {
  async create(data: CreateJunaOfferDTO) {
    if (data.isActive) {
      throw new ValidationError('Créez un brouillon, ajoutez des plats puis publiez l’offre.', 'JUNA_OFFER_EMPTY');
    }
    return junaOfferRepository.create({ ...data, isActive: false });
  }

  async update(id: string, data: UpdateJunaOfferDTO) {
    return prisma.$transaction(async tx => {
      const offer = await lockJunaOffer(tx, id);
      if (data.isActive ?? offer.isActive) assertJunaOfferPublishable(offer, data.mealType ?? offer.mealType);
      return tx.junaOffer.update({ where: { id }, data });
    });
  }

  async getById(id: string) {
    const offer = await junaOfferRepository.findById(id);
    if (!offer) throw new NotFoundError('Offre Juna introuvable', 'JUNA_OFFER_NOT_FOUND');
    return offer;
  }

  async list(includeInactive: boolean) {
    return junaOfferRepository.findMany(includeInactive);
  }

  async addItem(offerId: string, mealId: string) {
    return prisma.$transaction(async tx => {
      const offer = await lockJunaOffer(tx, offerId);
      const meal = await tx.meal.findUnique({
        where: { id: mealId },
        select: OFFER_WITH_ITEMS.items.include.meal.select,
      });
      if (!meal) throw new NotFoundError('Plat introuvable', 'MEAL_NOT_FOUND');
      assertJunaMealEligible(meal, offer.mealType);
      if (offer.items.some(item => item.mealId === mealId)) {
        throw new ConflictError('Ce plat est déjà dans l’offre', 'JUNA_OFFER_ITEM_EXISTS');
      }
      await tx.junaOfferItem.create({ data: { offerId, mealId } });
      return tx.junaOffer.findUniqueOrThrow({ where: { id: offerId }, include: OFFER_WITH_ITEMS });
    });
  }

  async removeItem(offerId: string, mealId: string) {
    return prisma.$transaction(async tx => {
      const offer = await lockJunaOffer(tx, offerId);
      if (!offer.items.some(item => item.mealId === mealId)) {
        throw new NotFoundError('Ce plat n’est pas dans l’offre', 'JUNA_OFFER_ITEM_NOT_FOUND');
      }
      if (offer.isActive && offer.items.length === 1) {
        throw new ValidationError('Dépubliez l’offre avant de retirer son dernier plat.', 'JUNA_OFFER_EMPTY');
      }
      await tx.junaOfferItem.delete({ where: { offerId_mealId: { offerId, mealId } } });
      return tx.junaOffer.findUniqueOrThrow({ where: { id: offerId }, include: OFFER_WITH_ITEMS });
    });
  }
}

export default new JunaOfferService();
