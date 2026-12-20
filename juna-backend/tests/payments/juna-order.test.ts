import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import prisma from '@/config/database';
import junaOfferService from '@/services/juna-offer.service';
import checkoutService from '@/services/juna-checkout.service';
import junaOrderService from '@/services/juna-order.service';
import orderService from '@/services/order.service';
import orderRepository from '@/repositories/order.repository';

let providerUserId: string, providerId: string, otherProviderUserId: string, otherProviderId: string;
let clientUserId: string, countryId: string, cityId: string, mealId: string, otherMealId: string, outsideMealId: string;
let offerId: string;

async function makePurchase(userId: string, mealsRemaining = 10) {
  const checkout = await checkoutService.prepare(userId, offerId, randomUUID());
  const now = new Date();
  return prisma.junaPurchase.create({
    data: {
      userId,
      offerId,
      checkoutId: checkout.id,
      mealsTotal: mealsRemaining,
      mealsRemaining,
      purchasedAt: now,
      expiresAt: new Date(now.getTime() + 21 * 86400000),
    },
  });
}

function orderInput(overrides: Partial<{
  clientRequestId: string; quantity: number; junaPurchaseId: string; mealId: string; deliveryMethod: 'DELIVERY' | 'PICKUP';
}> = {}) {
  return {
    clientRequestId: randomUUID(),
    quantity: 1,
    junaPurchaseId: '',
    mealId,
    deliveryMethod: 'PICKUP' as const,
    ...overrides,
  };
}

beforeAll(async () => {
  providerUserId = randomUUID();
  otherProviderUserId = randomUUID();
  clientUserId = randomUUID();
  await prisma.user.createMany({
    data: [providerUserId, otherProviderUserId, clientUserId].map((id) => ({
      id, email: `${id}@test.local`, name: 'Juna Order Test', password: 'unused', isVerified: true,
    })),
  });
  countryId = (await prisma.country.create({ data: { code: randomUUID().slice(0, 8), translations: { fr: 'Test' } } })).id;
  cityId = (await prisma.city.create({ data: { countryId, name: 'Test' } })).id;
  providerId = (
    await prisma.provider.create({
      data: {
        userId: providerUserId, businessName: 'Resto Order Test', businessAddress: 'Test', cityId,
        logo: 'https://example.invalid/a.jpg', status: 'APPROVED', acceptsDelivery: true, acceptsPickup: true,
      },
    })
  ).id;
  otherProviderId = (
    await prisma.provider.create({
      data: {
        userId: otherProviderUserId, businessName: 'Autre Resto', businessAddress: 'Test', cityId,
        logo: 'https://example.invalid/b.jpg', status: 'APPROVED', acceptsDelivery: true, acceptsPickup: true,
      },
    })
  ).id;
  mealId = (await prisma.meal.create({ data: { providerId, name: 'Riz au gras', description: 'Riz, viande', price: 2000, mealType: 'LUNCH', imageUrl: 'https://example.invalid/riz.jpg' } })).id;
  otherMealId = (await prisma.meal.create({ data: { providerId, name: 'Poulet braisé', description: 'Poulet', price: 2500, mealType: 'LUNCH', imageUrl: 'https://example.invalid/p.jpg' } })).id;
  outsideMealId = (await prisma.meal.create({ data: { providerId: otherProviderId, name: 'Plat hors pass', description: 'Non inclus', price: 1500, mealType: 'LUNCH', imageUrl: 'https://example.invalid/o.jpg' } })).id;

  const offer = await junaOfferService.create({ name: `Juna Order Test ${randomUUID().slice(0, 8)}`, price: 6000, mealsIncluded: 10, mealType: 'LUNCH', validityDays: 21, bonusMeals: 0, isActive: false });
  await junaOfferService.addItem(offer.id, mealId);
  await junaOfferService.update(offer.id, { isActive: true });
  offerId = offer.id;
});

afterAll(async () => {
  await prisma.supportTicket.deleteMany({ where: { userId: clientUserId } });
  await prisma.junaCreditMovement.deleteMany({ where: { purchase: { userId: clientUserId } } });
  await prisma.order.deleteMany({ where: { userId: clientUserId } });
  await prisma.junaPurchase.deleteMany({ where: { userId: clientUserId } });
  await prisma.junaCheckout.deleteMany({ where: { userId: clientUserId } });
  await prisma.junaOfferItem.deleteMany({ where: { mealId: { in: [mealId, otherMealId] } } });
  await prisma.junaOffer.deleteMany({ where: { id: offerId } });
  await prisma.meal.deleteMany({ where: { providerId: { in: [providerId, otherProviderId] } } });
  await prisma.provider.deleteMany({ where: { id: { in: [providerId, otherProviderId] } } });
  await prisma.city.delete({ where: { id: cityId } });
  await prisma.country.delete({ where: { id: countryId } });
  await prisma.user.deleteMany({ where: { id: { in: [providerUserId, otherProviderUserId, clientUserId] } } });
  await prisma.$disconnect();
});

test('crée une commande Juna, réserve le crédit exact et fige le prix restaurant courant', async () => {
  const purchase = await makePurchase(clientUserId);
  const order = await junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: purchase.id, quantity: 2 }));
  expect(order.amount).toBe(4000);
  expect(order.providerAmount).toBe(3800);
  expect(order.junaCommissionAmount).toBe(200);
  expect(order.mealUnitPriceSnapshot).toBe(2000);
  expect(order.junaQuantity).toBe(2);
  expect(order.status).toBe('PENDING');
  expect(order.autoConfirmAt!.getTime() - order.createdAt.getTime()).toBeCloseTo(8 * 3600000, -2);

  const updated = await prisma.junaPurchase.findUniqueOrThrow({ where: { id: purchase.id } });
  expect(updated.mealsRemaining).toBe(8);
  const movement = await prisma.junaCreditMovement.findUniqueOrThrow({ where: { orderId_type: { orderId: order.id, type: 'RESERVED' } } });
  expect(movement.quantity).toBe(2);

  expect(await prisma.payout.findUnique({ where: { orderId: order.id } })).toBeNull();
});

test('rejouer le même jeton client ne réserve jamais deux fois', async () => {
  const purchase = await makePurchase(clientUserId);
  const input = orderInput({ junaPurchaseId: purchase.id });
  const first = await junaOrderService.create(clientUserId, input);
  const replay = await junaOrderService.create(clientUserId, input);
  expect(replay.id).toBe(first.id);
  expect((await prisma.junaPurchase.findUniqueOrThrow({ where: { id: purchase.id } })).mealsRemaining).toBe(9);
});

test('refuse une commande sans crédits suffisants', async () => {
  const purchase = await makePurchase(clientUserId, 1);
  await expect(junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: purchase.id, quantity: 2 }))).rejects.toMatchObject({ code: 'JUNA_INSUFFICIENT_CREDITS' });
});

test('refuse un plat qui ne fait pas partie du pass acheté', async () => {
  const purchase = await makePurchase(clientUserId);
  await expect(junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: purchase.id, mealId: otherMealId }))).rejects.toMatchObject({ code: 'JUNA_MEAL_NOT_INCLUDED' });
});

test('refuse un mode de réception que le restaurant ne propose pas', async () => {
  const purchase = await makePurchase(clientUserId);
  await prisma.provider.update({ where: { id: providerId }, data: { acceptsDelivery: false } });
  try {
    await expect(junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: purchase.id, deliveryMethod: 'DELIVERY' }))).rejects.toMatchObject({ code: 'JUNA_DELIVERY_METHOD_UNAVAILABLE' });
  } finally {
    await prisma.provider.update({ where: { id: providerId }, data: { acceptsDelivery: true } });
  }
});

test('deux commandes concurrentes sur le dernier crédit : une seule aboutit', async () => {
  const purchase = await makePurchase(clientUserId, 1);
  const results = await Promise.allSettled([
    junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: purchase.id })),
    junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: purchase.id })),
  ]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
  expect((await prisma.junaPurchase.findUniqueOrThrow({ where: { id: purchase.id } })).mealsRemaining).toBe(0);
});

test('acceptation idempotente, puis refus impossible après acceptation', async () => {
  const purchase = await makePurchase(clientUserId);
  const order = await junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: purchase.id }));
  const accepted = await junaOrderService.accept(order.id, providerUserId);
  expect(accepted.status).toBe('ACCEPTED');
  const acceptedAgain = await junaOrderService.accept(order.id, providerUserId);
  expect(acceptedAgain.acceptedAt).toEqual(accepted.acceptedAt);
  await expect(junaOrderService.refuse(order.id, providerUserId)).rejects.toMatchObject({ code: 'ORDER_CANNOT_BE_REFUSED' });
  expect((await prisma.junaPurchase.findUniqueOrThrow({ where: { id: purchase.id } })).mealsRemaining).toBe(9);
});

test('refus avant acceptation restitue le crédit exactement une fois', async () => {
  const purchase = await makePurchase(clientUserId);
  const order = await junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: purchase.id }));
  const refused = await junaOrderService.refuse(order.id, providerUserId, 'Rupture de stock');
  expect(refused.status).toBe('CANCELLED');
  expect(refused.cancellationReason).toBe('Rupture de stock');
  expect((await prisma.junaPurchase.findUniqueOrThrow({ where: { id: purchase.id } })).mealsRemaining).toBe(10);
  await expect(junaOrderService.refuse(order.id, providerUserId)).rejects.toMatchObject({ code: 'ORDER_CANNOT_BE_REFUSED' });
  expect((await prisma.junaPurchase.findUniqueOrThrow({ where: { id: purchase.id } })).mealsRemaining).toBe(10);
});

test('annulation client libre avant acceptation restitue le crédit via la route existante', async () => {
  const purchase = await makePurchase(clientUserId);
  const order = await junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: purchase.id }));
  const cancelled = await orderService.cancel(order.id, clientUserId, 'USER');
  expect(cancelled.status).toBe('CANCELLED');
  expect((await prisma.junaPurchase.findUniqueOrThrow({ where: { id: purchase.id } })).mealsRemaining).toBe(10);
  await expect(orderService.cancel(order.id, clientUserId, 'USER')).rejects.toMatchObject({ code: 'ORDER_CANNOT_BE_CANCELLED' });
});

test('le client ne peut plus annuler librement une commande déjà acceptée (support requis)', async () => {
  const purchase = await makePurchase(clientUserId);
  const order = await junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: purchase.id }));
  await junaOrderService.accept(order.id, providerUserId);
  await expect(orderService.cancel(order.id, clientUserId, 'USER')).rejects.toMatchObject({ code: 'ORDER_CANNOT_BE_CANCELLED' });
  expect((await prisma.junaPurchase.findUniqueOrThrow({ where: { id: purchase.id } })).mealsRemaining).toBe(9);
});

test('un restaurant ne peut ni voir ni accepter/refuser la commande d\'un autre restaurant', async () => {
  const purchase = await makePurchase(clientUserId);
  const order = await junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: purchase.id }));
  await expect(junaOrderService.accept(order.id, otherProviderUserId)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(junaOrderService.refuse(order.id, otherProviderUserId)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(junaOrderService.getById(order.id, randomUUID(), 'PROVIDER')).rejects.toMatchObject({ code: 'FORBIDDEN' });
});

test('les commandes d\'un restaurant n\'incluent jamais celles d\'un autre restaurant', async () => {
  const purchase = await makePurchase(clientUserId);
  const order = await junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: purchase.id }));
  const mine = await junaOrderService.listForProvider(providerUserId);
  expect(mine.some((o) => o.id === order.id)).toBe(true);
  const others = await junaOrderService.listForProvider(otherProviderUserId);
  expect(others.some((o) => o.id === order.id)).toBe(false);
});

test('orderService.getById isole la commande au propriétaire, au restaurant concerné ou à un admin', async () => {
  const purchase = await makePurchase(clientUserId);
  const order = await junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: purchase.id }));
  await expect(orderService.getById(order.id, clientUserId, 'USER', null)).resolves.toMatchObject({ id: order.id });
  await expect(orderService.getById(order.id, randomUUID(), 'PROVIDER', providerId)).resolves.toMatchObject({ id: order.id });
  await expect(orderService.getById(order.id, randomUUID(), 'ADMIN', null)).resolves.toMatchObject({ id: order.id });
  await expect(orderService.getById(order.id, randomUUID(), 'USER', null)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(orderService.getById(order.id, randomUUID(), 'PROVIDER', otherProviderId)).rejects.toMatchObject({ code: 'FORBIDDEN' });
});

test('un jeton client rejoué avec un contenu différent est signalé, jamais traité comme la même commande', async () => {
  const purchase = await makePurchase(clientUserId);
  const clientRequestId = randomUUID();
  const first = await junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: purchase.id, clientRequestId, quantity: 1 }));
  await expect(
    junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: purchase.id, clientRequestId, quantity: 2 }))
  ).rejects.toMatchObject({ code: 'JUNA_ORDER_REQUEST_CONFLICT' });
  await expect(
    junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: purchase.id, clientRequestId, mealId: otherMealId }))
  ).rejects.toMatchObject({ code: 'JUNA_ORDER_REQUEST_CONFLICT' });
  // La commande d'origine et le solde ne doivent jamais être affectés par la reprise rejetée.
  expect((await prisma.order.findUniqueOrThrow({ where: { id: first.id } })).junaQuantity).toBe(1);
  expect((await prisma.junaPurchase.findUniqueOrThrow({ where: { id: purchase.id } })).mealsRemaining).toBe(9);
});

test('une collision de numéro de commande est absorbée par une nouvelle tentative, jamais par un échec visible', async () => {
  const purchase = await makePurchase(clientUserId);
  const collidingNumber = `ORD-COLLIDE-${randomUUID()}`;
  await prisma.order.create({ data: { userId: clientUserId, orderNumber: collidingNumber, amount: 1, deliveryMethod: 'PICKUP', status: 'CANCELLED' } });
  const spy = jest.spyOn(orderRepository, 'getNextOrderNumber').mockResolvedValueOnce(collidingNumber);
  try {
    const order = await junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: purchase.id }));
    expect(order.orderNumber).not.toBe(collidingNumber);
    expect((await prisma.junaPurchase.findUniqueOrThrow({ where: { id: purchase.id } })).mealsRemaining).toBe(9);
  } finally {
    spy.mockRestore();
    await prisma.order.deleteMany({ where: { orderNumber: collidingNumber } });
  }
});

test('deux commandes concurrentes sur des pass différents n\'échouent jamais sur le même numéro', async () => {
  const purchaseA = await makePurchase(clientUserId);
  const purchaseB = await makePurchase(clientUserId);
  const results = await Promise.allSettled([
    junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: purchaseA.id })),
    junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: purchaseB.id })),
  ]);
  expect(results.every((r) => r.status === 'fulfilled')).toBe(true);
  const [a, b] = results as PromiseFulfilledResult<Awaited<ReturnType<typeof junaOrderService.create>>>[];
  expect(a.value.orderNumber).not.toBe(b.value.orderNumber);
});

test('la suppression du plat ne transforme pas un rejeu identique en nouvelle commande ou en conflit', async () => {
  const meal = await prisma.meal.create({ data: { providerId, name: `Plat temporaire ${randomUUID()}`, description: 'Plat et jus inclus', price: 1600, mealType: 'LUNCH' } });
  await junaOfferService.addItem(offerId, meal.id);
  const purchase = await makePurchase(clientUserId);
  const input = orderInput({ junaPurchaseId: purchase.id, mealId: meal.id, quantity: 2 });
  const original = await junaOrderService.create(clientUserId, input);
  await prisma.meal.delete({ where: { id: meal.id } });
  const replay = await junaOrderService.create(clientUserId, input);
  expect(replay.id).toBe(original.id);
  expect(replay.mealId).toBeNull();
  expect(replay.junaRequestSnapshot).toMatchObject({ mealId: meal.id, quantity: 2 });
  await expect(junaOrderService.create(clientUserId, { ...input, quantity: 3 })).rejects.toMatchObject({ code: 'JUNA_ORDER_REQUEST_CONFLICT' });
  expect((await prisma.junaPurchase.findUniqueOrThrow({ where: { id: purchase.id } })).mealsRemaining).toBe(8);
  expect(await prisma.junaCreditMovement.count({ where: { orderId: original.id, type: 'RESERVED' } })).toBe(1);
});

test('la numérotation ne réutilise pas un trou après suppression et partage la séquence entre clients Prisma', async () => {
  const purchase = await makePurchase(clientUserId);
  const first = await junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: purchase.id }));
  const second = await junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: purchase.id }));
  await orderService.cancel(first.id, clientUserId, 'USER');
  await prisma.junaCreditMovement.deleteMany({ where: { orderId: first.id } });
  await prisma.order.delete({ where: { id: first.id } });
  const third = await junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: purchase.id }));
  const suffix = (number: string) => BigInt(number.split('-').pop()!);
  expect(suffix(third.orderNumber) > suffix(second.orderNumber)).toBe(true);
  const [standalone, transactional] = await Promise.all([
    orderRepository.getNextOrderNumber(),
    prisma.$transaction(tx => orderRepository.getNextOrderNumber(tx)),
  ]);
  expect(standalone).not.toBe(transactional);
  let rolledBackNumber = '';
  await expect(prisma.$transaction(async tx => {
    rolledBackNumber = await orderRepository.getNextOrderNumber(tx);
    throw new Error('Intentional rollback');
  })).rejects.toThrow('Intentional rollback');
  expect(suffix(await orderRepository.getNextOrderNumber()) > suffix(rolledBackNumber)).toBe(true);
});

test('deux intentions différentes concurrentes avec le même jeton ne débitent qu’un seul pass', async () => {
  const a = await makePurchase(clientUserId);
  const b = await makePurchase(clientUserId);
  const key = randomUUID();
  const result = await Promise.allSettled([
    junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: a.id, clientRequestId: key })),
    junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: b.id, clientRequestId: key })),
  ]);
  expect(result.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  const rejected = result.find(r => r.status === 'rejected') as PromiseRejectedResult;
  expect(rejected.reason.code).toBe('JUNA_ORDER_REQUEST_CONFLICT');
  const passes = await prisma.junaPurchase.findMany({ where: { id: { in: [a.id, b.id] } } });
  expect(passes.reduce((total, pass) => total + pass.mealsRemaining, 0)).toBe(19);
});

test('une ancienne intention impossible à reconstruire ne produit jamais de nouveau débit', async () => {
  const purchase = await makePurchase(clientUserId);
  const input = orderInput({ junaPurchaseId: purchase.id });
  const order = await junaOrderService.create(clientUserId, input);
  await prisma.order.update({ where: { id: order.id }, data: { junaRequestSnapshot: Prisma.DbNull } });
  await expect(junaOrderService.create(clientUserId, input)).rejects.toMatchObject({ code: 'JUNA_ORDER_REQUEST_UNVERIFIABLE' });
  expect((await prisma.junaPurchase.findUniqueOrThrow({ where: { id: purchase.id } })).mealsRemaining).toBe(9);
});

async function acceptedOrder() {
  const purchase = await makePurchase(clientUserId);
  const order = await junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: purchase.id }));
  await junaOrderService.accept(order.id, providerUserId);
  return { purchase, order };
}

test('le client confirme la réception : commande terminée, idempotent, jamais avant acceptation', async () => {
  const purchase = await makePurchase(clientUserId);
  const order = await junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: purchase.id }));
  await expect(junaOrderService.confirmReceived(order.id, clientUserId)).rejects.toMatchObject({ code: 'JUNA_ORDER_NOT_ACCEPTED' });

  await junaOrderService.accept(order.id, providerUserId);
  const confirmed = await junaOrderService.confirmReceived(order.id, clientUserId);
  expect(confirmed.status).toBe('COMPLETED');
  expect(confirmed.receivedConfirmedBy).toBe('CLIENT');
  expect(confirmed.receivedConfirmedAt).not.toBeNull();

  const replay = await junaOrderService.confirmReceived(order.id, clientUserId);
  expect(replay.receivedConfirmedAt).toEqual(confirmed.receivedConfirmedAt);
  await expect(junaOrderService.confirmReceived(order.id, randomUUID())).rejects.toMatchObject({ code: 'FORBIDDEN' });
});

test('une réclamation ouverte bloque la confirmation de réception', async () => {
  const { order } = await acceptedOrder();
  const ticket = await prisma.supportTicket.create({
    data: { userId: clientUserId, orderId: order.id, category: 'DELIVERY', subject: 'Non reçu', description: 'Test', status: 'OPEN' },
  });
  await expect(junaOrderService.confirmReceived(order.id, clientUserId)).rejects.toMatchObject({ code: 'JUNA_ORDER_CLAIM_BLOCKING' });
  await prisma.supportTicket.update({ where: { id: ticket.id }, data: { status: 'RESOLVED' } });
  const confirmed = await junaOrderService.confirmReceived(order.id, clientUserId);
  expect(confirmed.status).toBe('COMPLETED');
});

test('le cron ne confirme jamais une commande non acceptée, annulée, pas encore échue ou sous réclamation', async () => {
  const past = new Date(Date.now() - 1000);
  const future = new Date(Date.now() + 3600000);

  const pending = await junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: (await makePurchase(clientUserId)).id }));
  await prisma.order.update({ where: { id: pending.id }, data: { autoConfirmAt: past } });

  // Simule une annulation support après acceptation (pas encore un self-service, voir §3.10).
  const { order: cancelled } = await acceptedOrder();
  await prisma.order.update({ where: { id: cancelled.id }, data: { status: 'CANCELLED', autoConfirmAt: past } });

  const { order: notYetDue } = await acceptedOrder();
  await prisma.order.update({ where: { id: notYetDue.id }, data: { autoConfirmAt: future } });

  const { order: claimed } = await acceptedOrder();
  await prisma.order.update({ where: { id: claimed.id }, data: { autoConfirmAt: past } });
  await prisma.supportTicket.create({
    data: { userId: clientUserId, orderId: claimed.id, category: 'QUALITY', subject: 'Litige', description: 'Test', status: 'IN_PROGRESS' },
  });

  const { order: due, purchase: duePurchase } = await acceptedOrder();
  await prisma.order.update({ where: { id: due.id }, data: { autoConfirmAt: past } });

  await junaOrderService.autoConfirmDue();

  expect((await prisma.order.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe('PENDING');
  expect((await prisma.order.findUniqueOrThrow({ where: { id: cancelled.id } })).status).toBe('CANCELLED');
  expect((await prisma.order.findUniqueOrThrow({ where: { id: notYetDue.id } })).status).toBe('ACCEPTED');
  expect((await prisma.order.findUniqueOrThrow({ where: { id: claimed.id } })).status).toBe('ACCEPTED');
  const confirmedDue = await prisma.order.findUniqueOrThrow({ where: { id: due.id } });
  expect(confirmedDue.status).toBe('COMPLETED');
  expect(confirmedDue.receivedConfirmedBy).toBe('AUTOMATIC');
  expect((await prisma.junaPurchase.findUniqueOrThrow({ where: { id: duePurchase.id } })).mealsRemaining).toBe(9);
});

test('le cron rattrape une échéance ancienne après redémarrage, sans se limiter au jour courant', async () => {
  const { order, purchase } = await acceptedOrder();
  const longAgo = new Date(Date.now() - 30 * 86400000);
  await prisma.order.update({ where: { id: order.id }, data: { autoConfirmAt: longAgo, createdAt: longAgo } });
  await junaOrderService.autoConfirmDue();
  const confirmed = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
  expect(confirmed.status).toBe('COMPLETED');
  expect(confirmed.receivedConfirmedBy).toBe('AUTOMATIC');
  expect((await prisma.junaPurchase.findUniqueOrThrow({ where: { id: purchase.id } })).mealsRemaining).toBe(9);
});
