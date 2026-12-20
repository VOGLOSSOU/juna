import { randomUUID } from 'crypto';
import prisma from '@/config/database';
import junaOfferService from '@/services/juna-offer.service';
import { buildJunaOrderMealSnapshot } from '@/utils/juna-order-snapshot.util';
import orderService from '@/services/order.service';
import checkoutService from '@/services/juna-checkout.service';
import mealService from '@/services/meal.service';
import paymentService from '@/services/payment.service';
import feexPayService from '@/services/feexpay.service';
import { createMealSchema, updateMealSchema } from '@/validators/meal.validator';
import { createJunaOfferSchema } from '@/validators/juna.validator';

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
        mealType: 'LUNCH',
        imageUrl: 'https://example.invalid/poulet.jpg',
      },
    })
  ).id;
});

afterAll(async () => {
  await prisma.paymentAttempt.deleteMany({ where: { payment: { junaCheckout: { userId: providerUserId } } } });
  await prisma.payment.deleteMany({ where: { junaCheckout: { userId: providerUserId } } });
  await prisma.junaCreditMovement.deleteMany({ where: { purchase: { userId: providerUserId } } });
  await prisma.order.deleteMany({ where: { userId: providerUserId } });
  await prisma.junaPurchase.deleteMany({ where: { userId: providerUserId } });
  await prisma.junaCheckout.deleteMany({ where: { userId: providerUserId } });
  await prisma.junaOfferItem.deleteMany({ where: { mealId: { in: [mealId, otherMealId] } } });
  await prisma.junaOffer.deleteMany({ where: { name: { startsWith: 'Juna Test' } } });
  await prisma.meal.deleteMany({ where: { providerId } });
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
      isActive: false,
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
      isActive: false,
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
      isActive: false,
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

    await junaOfferService.addItem(active.id, mealId);
    await junaOfferService.update(active.id, { isActive: true });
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
      isActive: false,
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

async function draft() {
  return junaOfferService.create({ name: `Juna Test ${randomUUID()}`, price: 6000,
    mealsIncluded: 6, mealType: 'LUNCH', validityDays: 21, bonusMeals: 0, isActive: false });
}
async function published() {
  const offer = await draft();
  await junaOfferService.addItem(offer.id, mealId);
  await junaOfferService.update(offer.id, { isActive: true });
  return offer;
}

describe('Juna foundations regression coverage', () => {
  test('saves restaurant inclusions through validated creation/update, preserves omission and supports clearing', async () => {
    const data = createMealSchema.parse({ name: `Repas complet ${randomUUID()}`, description: 'Plat et jus inclus',
      price: 1800, mealType: 'LUNCH', imageUrl: 'https://example.invalid/meal.jpg',
      includedItems: [{ label: ' Jus de fruit ', quantity: 1 }, { label: 'Dessert' }] });
    const meal = await mealService.create(providerId, data);
    expect(meal?.includedItems).toEqual([{ label: 'Jus de fruit', quantity: 1 }, { label: 'Dessert' }]);
    const untouched = await mealService.update(meal!.id, providerId, updateMealSchema.parse({ description: 'Description nouvelle' }));
    expect(untouched?.includedItems).toEqual(meal?.includedItems);
    const updated = await mealService.update(meal!.id, providerId, updateMealSchema.parse({ includedItems: [{ label: 'Eau' }] }));
    expect(updated?.includedItems).toEqual([{ label: 'Eau' }]);
    expect((await mealService.update(meal!.id, providerId, updateMealSchema.parse({ includedItems: null })))?.includedItems).toBeNull();
    expect(createMealSchema.safeParse({ ...data, includedItems: [{ label: '', quantity: 0 }] }).success).toBe(false);
  });

  test('creates drafts by default and refuses empty publication or removal of the last published item', async () => {
    const input = createJunaOfferSchema.parse({ name: 'Juna Test Draft', price: 6000, mealsIncluded: 6, mealType: 'LUNCH', validityDays: 21 });
    expect(input.isActive).toBe(false);
    await expect(junaOfferService.create({ ...input, isActive: true })).rejects.toMatchObject({ code: 'JUNA_OFFER_EMPTY' });
    const offer = await junaOfferService.create(input);
    await expect(junaOfferService.update(offer.id, { isActive: true })).rejects.toMatchObject({ code: 'JUNA_OFFER_EMPTY' });
    await junaOfferService.addItem(offer.id, mealId);
    await junaOfferService.update(offer.id, { isActive: true });
    await expect(junaOfferService.removeItem(offer.id, mealId)).rejects.toMatchObject({ code: 'JUNA_OFFER_EMPTY' });
    expect((await junaOfferService.getById(offer.id)).items).toHaveLength(1);
    await junaOfferService.update(offer.id, { isActive: false });
    await junaOfferService.removeItem(offer.id, mealId);
  });

  test('refuses variable prices, unavailable meals and meal-type mismatch', async () => {
    const offer = await draft();
    const range = await prisma.meal.create({ data: { providerId, name: 'Variable', description: 'Prix à préciser', mealType: 'LUNCH', price: 1000, priceType: 'RANGE', priceMin: 1000, priceMax: 3000 } });
    await expect(junaOfferService.addItem(offer.id, range.id)).rejects.toMatchObject({ code: 'JUNA_MEAL_PRICE_UNDETERMINED' });
    await prisma.meal.update({ where: { id: range.id }, data: { priceType: 'FIXED', isActive: false } });
    await expect(junaOfferService.addItem(offer.id, range.id)).rejects.toMatchObject({ code: 'JUNA_MEAL_UNAVAILABLE' });
    await prisma.meal.update({ where: { id: range.id }, data: { isActive: true, mealType: 'DINNER' } });
    await expect(junaOfferService.addItem(offer.id, range.id)).rejects.toMatchObject({ code: 'JUNA_MEAL_TYPE_MISMATCH' });
    const live = await published();
    await expect(junaOfferService.update(live.id, { mealType: 'DINNER' })).rejects.toMatchObject({ code: 'JUNA_MEAL_TYPE_MISMATCH' });
  });

  test('serializes concurrent publication and last-item removal, preserving a valid published offer', async () => {
    const offer = await draft();
    await junaOfferService.addItem(offer.id, mealId);
    const result = await Promise.allSettled([
      junaOfferService.update(offer.id, { isActive: true }),
      junaOfferService.removeItem(offer.id, mealId),
    ]);
    expect(result.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    const final = await junaOfferService.getById(offer.id);
    expect(!final.isActive || final.items.length > 0).toBe(true);
  });

  test('checkout freezes rights across offer edits/removal and concurrent retries, without freezing future restaurant prices', async () => {
    const offer = await published();
    const key = randomUUID();
    const [first, same] = await Promise.all([
      checkoutService.prepare(providerUserId, offer.id, key),
      checkoutService.prepare(providerUserId, offer.id, key),
    ]);
    expect(same.id).toBe(first.id);
    expect(first.itemsSnapshot).toEqual(expect.arrayContaining([expect.objectContaining({ mealId, providerId, priceAtCheckout: 2000 })]));
    await junaOfferService.update(offer.id, { price: 8000, bonusMeals: 2, isActive: false });
    await junaOfferService.removeItem(offer.id, mealId);
    await prisma.meal.update({ where: { id: mealId }, data: { price: 2400 } });
    try {
      const retry = await checkoutService.prepare(providerUserId, offer.id, key);
      expect(retry.id).toBe(first.id);
      expect(retry.amount).toBe(6000);
      expect(retry.bonusMealsSnapshot).toBe(0);
      expect(retry.itemsSnapshot).toEqual(first.itemsSnapshot);
      expect((await prisma.meal.findUniqueOrThrow({ where: { id: mealId } })).price).toBe(2400);
      const other = await draft();
      await expect(checkoutService.prepare(providerUserId, other.id, key)).rejects.toMatchObject({ code: 'JUNA_CHECKOUT_REQUEST_CONFLICT' });
      await expect(checkoutService.prepare(randomUUID(), offer.id, key)).rejects.toMatchObject({ code: 'JUNA_CHECKOUT_REQUEST_CONFLICT' });
    } finally {
      await prisma.meal.update({ where: { id: mealId }, data: { price: 2000 } });
    }
  });

  test('does not prepare checkout from an unpublished offer or a meal that became unavailable', async () => {
    const offer = await draft();
    await expect(checkoutService.prepare(providerUserId, offer.id, randomUUID())).rejects.toMatchObject({ code: 'JUNA_OFFER_UNAVAILABLE' });
    const live = await published();
    await prisma.meal.update({ where: { id: mealId }, data: { isActive: false } });
    try {
      await expect(checkoutService.prepare(providerUserId, live.id, randomUUID())).rejects.toMatchObject({ code: 'JUNA_MEAL_UNAVAILABLE' });
    } finally { await prisma.meal.update({ where: { id: mealId }, data: { isActive: true } }); }
  });

  test('subscription webhook, status and reconciliation ignore a pending Juna payment, including a terminal callback', async () => {
    const offer = await published();
    const checkout = await checkoutService.prepare(providerUserId, offer.id, randomUUID());
    const payment = await prisma.payment.create({ data: { userId: providerUserId, junaCheckoutId: checkout.id, amount: 6000, gateway: 'FEEXPAY', method: 'MOBILE_MONEY_MTN', status: 'PROCESSING' } });
    const reference = randomUUID();
    const attempt = await prisma.paymentAttempt.create({ data: { paymentId: payment.id, gateway: 'FEEXPAY', status: 'PROCESSING', reference, callbackInfo: `juna:${checkout.id}`, amount: 6000, currency: 'XOF', method: 'MOBILE_MONEY_MTN', createdAt: new Date(Date.now() - 120000) } });
    const remote = jest.spyOn(feexPayService, 'getDepositStatus');
    const history = jest.spyOn(feexPayService, 'findReference');
    try {
      await expect(paymentService.handleWebhook({ reference, amount: 6000, status: 'SUCCESSFUL', callback_info: `juna:${checkout.id}` })).rejects.toMatchObject({ code: 'PAYMENT_ATTEMPT_NOT_FOUND' });
      await paymentService.reconcilePendingPayments();
      await expect(paymentService.getStatus(payment.id, providerUserId)).rejects.toMatchObject({ code: 'PAYMENT_NOT_FOUND' });
      await prisma.paymentAttempt.update({ where: { id: attempt.id }, data: { reference: null } });
      await expect(paymentService.handleWebhook({ reference, amount: 6000, status: 'SUCCESSFUL', callback_info: `juna:${checkout.id}` })).rejects.toMatchObject({ code: 'PAYMENT_ATTEMPT_NOT_FOUND' });
      await prisma.paymentAttempt.update({ where: { id: attempt.id }, data: { reference, status: 'SUCCESS' } });
      await expect(paymentService.handleWebhook({ reference, amount: 6000, status: 'SUCCESSFUL' })).rejects.toMatchObject({ code: 'PAYMENT_ATTEMPT_NOT_FOUND' });
      expect(remote).not.toHaveBeenCalled();
      expect(history).not.toHaveBeenCalled();
      expect((await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe('PROCESSING');
    } finally { remote.mockRestore(); history.mockRestore(); }
  });
});

test('order snapshots survive price/content changes and deletion; cancellation restores the exact reservation once', async () => {
  const meal = await prisma.meal.create({ data: { providerId, name: 'Plat et jus', description: 'Un repas complet',
    price: 2000, mealType: 'LUNCH', includedItems: [{ label: 'Jus', quantity: 1 }] }, include: { provider: true } });
  const offer = await draft();
  await junaOfferService.addItem(offer.id, meal.id);
  await junaOfferService.update(offer.id, { isActive: true });
  const checkout = await checkoutService.prepare(providerUserId, offer.id, randomUUID());
  const purchase = await prisma.junaPurchase.create({ data: { userId: providerUserId, offerId: offer.id, checkoutId: checkout.id,
    mealsTotal: 6, mealsRemaining: 4, purchasedAt: new Date(), expiresAt: new Date(Date.now() + 86400000) } });
  const order = await prisma.order.create({ data: { userId: providerUserId, junaPurchaseId: purchase.id,
    mealId: meal.id, orderNumber: `JUNA-REVIEW-${randomUUID()}`, amount: 4000, providerAmount: 3800,
    junaCommissionAmount: 200, deliveryMethod: 'PICKUP', junaClientRequestId: randomUUID(),
    ...buildJunaOrderMealSnapshot(meal, 2) } });
  await prisma.junaCreditMovement.create({ data: { purchaseId: purchase.id, orderId: order.id, type: 'RESERVED', quantity: 2 } });
  await prisma.meal.update({ where: { id: meal.id }, data: { price: 2400, includedItems: [{ label: 'Eau' }] } });
  const current = await prisma.meal.findUniqueOrThrow({ where: { id: meal.id }, include: { provider: true } });
  expect(buildJunaOrderMealSnapshot(current).mealUnitPriceSnapshot).toBe(2400);
  await mealService.delete(meal.id, providerId);
  const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
  expect(saved.mealId).toBeNull();
  expect(saved.junaProviderIdSnapshot).toBe(providerId);
  expect(saved.mealUnitPriceSnapshot).toBe(2000);
  expect(saved.providerAmount).toBe(3800);
  expect(saved.mealContentSnapshot).toMatchObject({ includedItems: [{ label: 'Jus', quantity: 1 }] });
  const storedCheckout = await prisma.junaCheckout.findUniqueOrThrow({ where: { id: checkout.id } });
  expect(storedCheckout.itemsSnapshot).toEqual(expect.arrayContaining([expect.objectContaining({ mealId: meal.id })]));
  const result = await Promise.allSettled([
    orderService.cancel(order.id, providerUserId, 'USER'),
    orderService.cancel(order.id, providerUserId, 'USER'),
  ]);
  expect(result.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  expect((await prisma.junaPurchase.findUniqueOrThrow({ where: { id: purchase.id } })).mealsRemaining).toBe(6);
  expect(await prisma.junaCreditMovement.count({ where: { orderId: order.id, type: 'RESTORED' } })).toBe(1);
});
