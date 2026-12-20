import { randomUUID } from 'crypto';
import prisma from '@/config/database';
import junaOfferService from '@/services/juna-offer.service';

let providerUserId: string, countryId: string, cityId: string, providerId: string, mealId: string, otherMealId: string;

beforeAll(async () => {
  providerUserId = randomUUID();
  await prisma.user.create({
    data: {
      id: providerUserId,
      email: `${providerUserId}@example.invalid`,
      name: 'Juna Offer Test',
      password: 'unused',
      isVerified: true,
    },
  });
  countryId = (
    await prisma.country.create({ data: { code: randomUUID().slice(0, 8), translations: { fr: 'Test' } } })
  ).id;
  cityId = (await prisma.city.create({ data: { countryId, name: 'Test' } })).id;
  providerId = (
    await prisma.provider.create({
      data: {
        userId: providerUserId,
        businessName: 'Resto Test',
        businessAddress: 'Test',
        cityId,
        logo: 'https://example.invalid/test.jpg',
        status: 'APPROVED',
      },
    })
  ).id;
  mealId = (
    await prisma.meal.create({
      data: {
        providerId,
        name: 'Riz au gras',
        description: 'Riz, viande, légumes',
        price: 2000,
        mealType: 'LUNCH',
        imageUrl: 'https://example.invalid/riz.jpg',
      },
    })
  ).id;
  otherMealId = (
    await prisma.meal.create({
      data: {
        providerId,
        name: 'Poulet braisé',
        description: 'Poulet, piment',
        price: 2500,
        mealType: 'DINNER',
        imageUrl: 'https://example.invalid/poulet.jpg',
      },
    })
  ).id;
});

afterAll(async () => {
  await prisma.junaOfferItem.deleteMany({ where: { mealId: { in: [mealId, otherMealId] } } });
  await prisma.junaOffer.deleteMany({ where: { name: { startsWith: 'Juna Test' } } });
  await prisma.meal.deleteMany({ where: { id: { in: [mealId, otherMealId] } } });
  await prisma.provider.delete({ where: { id: providerId } });
  await prisma.city.delete({ where: { id: cityId } });
  await prisma.country.delete({ where: { id: countryId } });
  await prisma.user.delete({ where: { id: providerUserId } });
  await prisma.$disconnect();
});

describe('JunaOfferService (admin)', () => {
  test('crée une offre, y ajoute un plat, et le retire', async () => {
    const offer = await junaOfferService.create({
      name: `Juna Test ${randomUUID().slice(0, 8)}`,
      price: 6000,
      mealsIncluded: 6,
      mealType: 'LUNCH',
      validityDays: 21,
      bonusMeals: 0,
      isActive: true,
    });
    expect(offer.mealsIncluded).toBe(6);

    const withItem = await junaOfferService.addItem(offer.id, mealId);
    expect(withItem?.items).toHaveLength(1);
    expect(withItem?.items[0].meal.id).toBe(mealId);

    await expect(junaOfferService.addItem(offer.id, mealId)).rejects.toMatchObject({
      code: 'JUNA_OFFER_ITEM_EXISTS',
    });

    const withTwoItems = await junaOfferService.addItem(offer.id, otherMealId);
    expect(withTwoItems?.items).toHaveLength(2);

    const afterRemoval = await junaOfferService.removeItem(offer.id, mealId);
    expect(afterRemoval?.items).toHaveLength(1);
    expect(afterRemoval?.items[0].meal.id).toBe(otherMealId);

    await expect(junaOfferService.removeItem(offer.id, mealId)).rejects.toMatchObject({
      code: 'JUNA_OFFER_ITEM_NOT_FOUND',
    });
  });

  test('refuse d\'ajouter un plat inexistant', async () => {
    const offer = await junaOfferService.create({
      name: `Juna Test ${randomUUID().slice(0, 8)}`,
      price: 6000,
      mealsIncluded: 6,
      mealType: 'LUNCH',
      validityDays: 21,
      bonusMeals: 0,
      isActive: true,
    });
    await expect(junaOfferService.addItem(offer.id, randomUUID())).rejects.toMatchObject({
      code: 'MEAL_NOT_FOUND',
    });
  });

  test('la liste par défaut exclut les offres désactivées, includeInactive les ramène', async () => {
    const active = await junaOfferService.create({
      name: `Juna Test Active ${randomUUID().slice(0, 8)}`,
      price: 5000,
      mealsIncluded: 5,
      mealType: 'LUNCH',
      validityDays: 21,
      bonusMeals: 0,
      isActive: true,
    });
    const inactive = await junaOfferService.create({
      name: `Juna Test Inactive ${randomUUID().slice(0, 8)}`,
      price: 5000,
      mealsIncluded: 5,
      mealType: 'LUNCH',
      validityDays: 21,
      bonusMeals: 0,
      isActive: false,
    });

    const onlyActive = await junaOfferService.list(false);
    expect(onlyActive.some((o) => o.id === active.id)).toBe(true);
    expect(onlyActive.some((o) => o.id === inactive.id)).toBe(false);

    const all = await junaOfferService.list(true);
    expect(all.some((o) => o.id === active.id)).toBe(true);
    expect(all.some((o) => o.id === inactive.id)).toBe(true);
  });

  test('met à jour une offre (bonus promo figé par la suite, pas recalculé ici)', async () => {
    const offer = await junaOfferService.create({
      name: `Juna Test ${randomUUID().slice(0, 8)}`,
      price: 6000,
      mealsIncluded: 6,
      mealType: 'LUNCH',
      validityDays: 21,
      bonusMeals: 0,
      isActive: true,
    });
    const updated = await junaOfferService.update(offer.id, { bonusMeals: 2, promoLabel: 'Lancement' });
    expect(updated.bonusMeals).toBe(2);
    expect(updated.promoLabel).toBe('Lancement');
  });

  test('404 claire sur une offre inexistante', async () => {
    await expect(junaOfferService.getById(randomUUID())).rejects.toMatchObject({
      code: 'JUNA_OFFER_NOT_FOUND',
    });
  });
});
