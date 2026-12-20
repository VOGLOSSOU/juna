import prisma from '@/config/database';
import { Prisma } from '@prisma/client';

export const OFFER_WITH_ITEMS = {
  items: {
    include: {
      meal: {
        select: {
          id: true,
          name: true,
          description: true,
          price: true,
          priceType: true,
          imageUrl: true,
          mealType: true,
          isActive: true,
          includedItems: true,
          provider: { select: { id: true, businessName: true, logo: true, status: true, acceptsDelivery: true, acceptsPickup: true } },
        },
      },
    },
  },
} as const;

export class JunaOfferRepository {
  create(data: Prisma.JunaOfferCreateInput) {
    return prisma.junaOffer.create({ data });
  }

  update(id: string, data: Prisma.JunaOfferUpdateInput) {
    return prisma.junaOffer.update({ where: { id }, data });
  }

  findById(id: string) {
    return prisma.junaOffer.findUnique({ where: { id }, include: OFFER_WITH_ITEMS });
  }

  findMany(includeInactive: boolean) {
    return prisma.junaOffer.findMany({
      where: includeInactive ? undefined : { isActive: true },
      include: OFFER_WITH_ITEMS,
      orderBy: { createdAt: 'desc' },
    });
  }

  addItem(offerId: string, mealId: string) {
    return prisma.junaOfferItem.create({ data: { offerId, mealId } });
  }

  removeItem(offerId: string, mealId: string) {
    return prisma.junaOfferItem.delete({
      where: { offerId_mealId: { offerId, mealId } },
    });
  }

  findItem(offerId: string, mealId: string) {
    return prisma.junaOfferItem.findUnique({
      where: { offerId_mealId: { offerId, mealId } },
    });
  }
}

export default new JunaOfferRepository();
