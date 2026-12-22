import { cleanupJunaFixtureEmails } from './helpers/juna-email-cleanup';
import { randomUUID } from 'crypto';
import express from 'express';
import request from 'supertest';
import ticketService from '@/services/ticket.service';
import { resolveTicketSchema } from '@/validators/ticket.validator';
import junaPurchaseService from '@/services/juna-purchase.service';
import ticketRoutes from '@/routes/ticket.routes';
import junaRoutes from '@/routes/juna.routes';
import { errorHandler } from '@/middlewares/error.middleware';
import { generateAccessToken } from '@/utils/jwt.util';
import * as orderLocks from '@/utils/payment-lock.util';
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
const adminUserId = randomUUID();
const claimApp = express();
claimApp.use(express.json());
claimApp.use('/tickets', ticketRoutes);
claimApp.use('/juna', junaRoutes);
claimApp.use(errorHandler);
const ticketAuth = (userId: string, role: 'USER' | 'ADMIN' = 'USER') => ({
  Authorization: `Bearer ${generateAccessToken({ userId, role, email: `${userId}@test.local` })}`,
});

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
  await prisma.user.create({ data: { id: adminUserId, email: `${adminUserId}@test.local`, name: 'Support admin', password: 'unused', role: 'ADMIN', isVerified: true } });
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
  await cleanupJunaFixtureEmails([clientUserId], [providerId, otherProviderId]);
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
  await prisma.user.deleteMany({ where: { id: { in: [providerUserId, otherProviderUserId, clientUserId, adminUserId] } } });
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
  expect(await prisma.junaEmailDelivery.count({ where: { eventKey: { startsWith: `JUNA_RECEIPT:${order.id}:` } } })).toBe(3);
  expect(await prisma.notification.count({ where: { eventKey: { startsWith: `JUNA_RECEIPT:${order.id}:` } } })).toBe(2);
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
  await prisma.order.update({ where: { id: pending.id }, data: { autoConfirmAt: past, acceptedAt: new Date(past.getTime() - 60000) } });

  // Simule une annulation support après acceptation (pas encore un self-service, voir §3.10).
  const { order: cancelled } = await acceptedOrder();
  await prisma.order.update({ where: { id: cancelled.id }, data: { status: 'CANCELLED', autoConfirmAt: past } });

  const { order: notYetDue } = await acceptedOrder();
  await prisma.order.update({ where: { id: notYetDue.id }, data: { autoConfirmAt: future } });

  const { order: claimed } = await acceptedOrder();
  await prisma.order.update({ where: { id: claimed.id }, data: { autoConfirmAt: past, acceptedAt: new Date(past.getTime() - 60000) } });
  await prisma.supportTicket.create({
    data: { userId: clientUserId, orderId: claimed.id, category: 'QUALITY', subject: 'Litige', description: 'Test', status: 'IN_PROGRESS' },
  });

  const { order: due, purchase: duePurchase } = await acceptedOrder();
  await prisma.order.update({ where: { id: due.id }, data: { autoConfirmAt: past, acceptedAt: new Date(past.getTime() - 60000) } });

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
  await prisma.order.update({ where: { id: order.id }, data: { autoConfirmAt: new Date(longAgo.getTime() + 8 * 3600000), createdAt: longAgo, acceptedAt: new Date(longAgo.getTime() + 60000) } });
  await junaOrderService.autoConfirmDue();
  const confirmed = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
  expect(confirmed.status).toBe('COMPLETED');
  expect(confirmed.receivedConfirmedBy).toBe('AUTOMATIC');
  expect((await prisma.junaPurchase.findUniqueOrThrow({ where: { id: purchase.id } })).mealsRemaining).toBe(9);
});

const claimData = (orderId: string) => ({ orderId, category: 'DELIVERY' as const, subject: 'Repas non reçu', description: 'Je souhaite contacter le support.' });
async function makeOverdue(orderId: string) {
  const createdAt = new Date(Date.now() - 9 * 3600000);
  return prisma.order.update({ where: { id: orderId }, data: {
    createdAt, acceptedAt: new Date(createdAt.getTime() + 60000),
    autoConfirmAt: new Date(createdAt.getTime() + 8 * 3600000),
  } });
}

test('une acceptation tardive reste hors du cron, mais le client peut confirmer explicitement', async () => {
  const purchase = await makePurchase(clientUserId);
  const order = await junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: purchase.id }));
  await makeOverdue(order.id);
  await prisma.order.update({ where: { id: order.id }, data: { acceptedAt: null } });
  const accepted = await junaOrderService.accept(order.id, providerUserId);
  expect(accepted.junaAutoConfirmBlockReason).toBe('LATE_ACCEPTANCE');
  await junaOrderService.autoConfirmDue();
  expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('ACCEPTED');
  expect((await junaOrderService.confirmReceived(order.id, clientUserId)).receivedConfirmedBy).toBe('CLIENT');
});

test('le cron ignore les réclamations avant la limite du lot, même pour des tickets historiques', async () => {
  const blocked = await acceptedOrder();
  await makeOverdue(blocked.order.id);
  await prisma.supportTicket.create({ data: { ...claimData(blocked.order.id), userId: clientUserId } });
  const valid = await acceptedOrder();
  await makeOverdue(valid.order.id);
  await junaOrderService.autoConfirmDue(1);
  expect((await prisma.order.findUniqueOrThrow({ where: { id: blocked.order.id } })).status).toBe('ACCEPTED');
  expect((await prisma.order.findUniqueOrThrow({ where: { id: valid.order.id } })).status).toBe('COMPLETED');
});

test('API réclamation : authentification, propriété, lecture privée, liste et validation', async () => {
  const { order } = await acceptedOrder();
  expect((await request(claimApp).post('/tickets').send(claimData(order.id))).status).toBe(401);
  expect((await request(claimApp).post('/tickets').set(ticketAuth(otherProviderUserId)).send(claimData(order.id))).status).toBe(403);
  expect((await request(claimApp).post('/tickets').set(ticketAuth(clientUserId)).send({})).status).toBe(400);
  const created = await request(claimApp).post('/tickets').set(ticketAuth(clientUserId)).send(claimData(order.id));
  expect(created.status).toBe(201);
  const id = created.body.data.id;
  expect((await request(claimApp).get(`/tickets/${id}`).set(ticketAuth(otherProviderUserId))).status).toBe(403);
  expect((await request(claimApp).get(`/tickets/${id}`).set(ticketAuth(clientUserId))).status).toBe(200);
  const mine = await request(claimApp).get('/tickets/me').set(ticketAuth(clientUserId));
  expect(mine.status).toBe(200);
  expect(mine.body.data.items.some((t: { id: string }) => t.id === id)).toBe(true);
  expect((await request(claimApp).get('/tickets/admin').set(ticketAuth(clientUserId))).status).toBe(403);
  expect((await request(claimApp).get('/tickets/admin').set(ticketAuth(adminUserId, 'ADMIN'))).status).toBe(200);
  expect((await request(claimApp).post(`/juna/orders/${order.id}/confirm-received`).set(ticketAuth(clientUserId))).status).toBe(409);
  expect((await request(claimApp).post(`/tickets/${id}/resolve`).set(ticketAuth(clientUserId)).send({ action: 'NO_ORDER_CHANGE', note: 'Interdit' })).status).toBe(403);
  expect((await request(claimApp).post(`/tickets/${id}/resolve`).set(ticketAuth(adminUserId, 'ADMIN')).send({})).status).toBe(400);
  expect((await request(claimApp).post(`/tickets/${id}/resolve`).set(ticketAuth(adminUserId, 'ADMIN')).send({ action: 'NO_ORDER_CHANGE', note: 'Attente du client' })).status).toBe(200);
});

test('clôturer sans décision de réception ne relance ni le cron ni le reversement ; décision explicite auditée ensuite', async () => {
  const { order } = await acceptedOrder();
  await makeOverdue(order.id);
  const ticket = await ticketService.create(clientUserId, claimData(order.id));
  await expect(ticketService.resolve(ticket.id, clientUserId, 'USER', { action: 'NO_ORDER_CHANGE', note: 'Interdit' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  const closed = await ticketService.resolve(ticket.id, adminUserId, 'ADMIN', { action: 'NO_ORDER_CHANGE', note: 'En attente de la confirmation du client.' });
  await junaOrderService.autoConfirmDue();
  const held = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
  expect(held.status).toBe('ACCEPTED');
  expect(held.junaPayoutBlockedAt).not.toBeNull();
  const same = await ticketService.resolve(ticket.id, adminUserId, 'ADMIN', { action: 'NO_ORDER_CHANGE', note: 'Rejeu' });
  expect(same.resolvedAt).toEqual(closed.resolvedAt);
  expect(await prisma.ticketMessage.count({ where: { ticketId: ticket.id } })).toBe(1);
  await ticketService.resolve(ticket.id, adminUserId, 'ADMIN', { action: 'CONFIRM_RECEIVED', note: 'Réception vérifiée avec le client.' });
  const received = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
  expect(received.receivedConfirmedBy).toBe('SUPPORT');
  expect(received.junaPayoutBlockedAt).toBeNull();
  expect(await prisma.ticketMessage.count({ where: { ticketId: ticket.id } })).toBe(2);
});

test('un ticket historique fermé sans décision n’autorise pas le cron', async () => {
  const { order } = await acceptedOrder();
  await makeOverdue(order.id);
  await prisma.supportTicket.create({ data: { ...claimData(order.id), userId: clientUserId, status: 'RESOLVED' } });
  await junaOrderService.autoConfirmDue();
  expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('ACCEPTED');
});

test('le client peut confirmer après clôture du ticket, sans nouvelle consommation de crédit', async () => {
  const { order, purchase } = await acceptedOrder();
  const ticket = await ticketService.create(clientUserId, claimData(order.id));
  await ticketService.resolve(ticket.id, adminUserId, 'ADMIN', { action: 'NO_ORDER_CHANGE', note: 'Le client doit confirmer sa réception.' });
  const received = await junaOrderService.confirmReceived(order.id, clientUserId);
  expect(received.receivedConfirmedBy).toBe('CLIENT');
  expect(received.junaPayoutBlockedAt).toBeNull();
  expect((await prisma.junaPurchase.findUniqueOrThrow({ where: { id: purchase.id } })).mealsRemaining).toBe(9);
});

test('l’annulation support après acceptation restitue les crédits une seule fois et conserve la décision', async () => {
  const { order, purchase } = await acceptedOrder();
  const ticket = await ticketService.create(clientUserId, claimData(order.id));
  const data = { action: 'CANCEL_ORDER' as const, note: 'Le restaurant confirme la non-livraison.' };
  await Promise.all([
    ticketService.resolve(ticket.id, adminUserId, 'ADMIN', data),
    ticketService.resolve(ticket.id, adminUserId, 'ADMIN', data),
  ]);
  expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('CANCELLED');
  expect((await prisma.junaPurchase.findUniqueOrThrow({ where: { id: purchase.id } })).mealsRemaining).toBe(10);
  expect(await prisma.junaCreditMovement.count({ where: { orderId: order.id, type: 'RESTORED' } })).toBe(1);
  expect(await prisma.ticketMessage.count({ where: { ticketId: ticket.id } })).toBe(1);
});

test('une autre réclamation active bloque une décision de réception support', async () => {
  const { order } = await acceptedOrder();
  const a = await ticketService.create(clientUserId, claimData(order.id));
  const b = await ticketService.create(clientUserId, claimData(order.id));
  await expect(ticketService.resolve(a.id, adminUserId, 'ADMIN', { action: 'CONFIRM_RECEIVED', note: 'Autre dossier ouvert' })).rejects.toMatchObject({ code: 'JUNA_ORDER_CLAIM_BLOCKING' });
  await ticketService.resolve(b.id, adminUserId, 'ADMIN', { action: 'NO_ORDER_CHANGE', note: 'Dossier regroupé avec le premier.' });
  await ticketService.resolve(a.id, adminUserId, 'ADMIN', { action: 'CONFIRM_RECEIVED', note: 'Vérification de tous les dossiers.' });
});

test('une réclamation postérieure à la réception bloque le versement sans réécrire la réception', async () => {
  const { order } = await acceptedOrder();
  const received = await junaOrderService.confirmReceived(order.id, clientUserId);
  const ticket = await ticketService.create(clientUserId, claimData(order.id));
  const held = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
  expect(held.receivedConfirmedAt).toEqual(received.receivedConfirmedAt);
  expect(held.junaPayoutBlockedAt).not.toBeNull();
  await junaOrderService.confirmReceived(order.id, clientUserId);
  expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).junaPayoutBlockedAt).not.toBeNull();
  await expect(ticketService.resolve(ticket.id, adminUserId, 'ADMIN', { action: 'CANCEL_ORDER', note: 'Déjà reçue : pas de restitution automatique.' })).rejects.toMatchObject({ code: 'ORDER_CANNOT_BE_CANCELLED' });
  await ticketService.resolve(ticket.id, adminUserId, 'ADMIN', { action: 'CONFIRM_RECEIVED', note: 'Réception maintenue après vérification.' });
  expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).junaPayoutBlockedAt).toBeNull();
});

test('réclamation et cron partagent le verrou : une réclamation gagnante empêche la clôture automatique', async () => {
  const { order } = await acceptedOrder();
  await makeOverdue(order.id);
  let signalLocked!: () => void, release!: () => void, signalAuto!: () => void;
  const locked = new Promise<void>(resolve => { signalLocked = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const autoStarted = new Promise<void>(resolve => { signalAuto = resolve; });
  const originalLock = orderLocks.lockPaymentOrder;
  let calls = 0;
  const spy = jest.spyOn(orderLocks, 'lockPaymentOrder').mockImplementation(async (tx, id) => {
    const call = id === order.id ? ++calls : 0;
    if (call === 2) signalAuto();
    await originalLock(tx, id);
    if (call === 1) { signalLocked(); await gate; }
  });
  const claim = ticketService.create(clientUserId, claimData(order.id));
  let cron: Promise<void> | undefined;
  try {
    await locked;
    cron = junaOrderService.autoConfirmDue();
    await autoStarted;
    release();
    await Promise.all([claim, cron]);
    const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(saved.status).toBe('ACCEPTED');
    expect(saved.junaPayoutBlockedAt).not.toBeNull();
  } finally {
    release();
    await Promise.allSettled([claim, ...(cron ? [cron] : [])]);
    spy.mockRestore();
  }
});

test('deux crons et la confirmation client concurrents ne consomment aucun crédit supplémentaire', async () => {
  const { order, purchase } = await acceptedOrder();
  await makeOverdue(order.id);
  await Promise.all([
    junaOrderService.autoConfirmDue(),
    junaOrderService.autoConfirmDue(),
    junaOrderService.confirmReceived(order.id, clientUserId),
  ]);
  const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
  const replay = await junaOrderService.confirmReceived(order.id, clientUserId);
  expect(saved.status).toBe('COMPLETED');
  expect(replay.receivedConfirmedAt).toEqual(saved.receivedConfirmedAt);
  expect((await prisma.junaPurchase.findUniqueOrThrow({ where: { id: purchase.id } })).mealsRemaining).toBe(9);
  expect(await prisma.junaCreditMovement.count({ where: { orderId: order.id } })).toBe(1);
});

test('le support prolonge un pass depuis son échéance actuelle, sans confirmer ni annuler la commande en cours', async () => {
  const { order, purchase } = await acceptedOrder();
  const before = await prisma.junaPurchase.findUniqueOrThrow({ where: { id: purchase.id } });
  const ticket = await ticketService.create(clientUserId, claimData(order.id));
  const extended = await ticketService.resolve(ticket.id, adminUserId, 'ADMIN', { action: 'EXTEND_VALIDITY', note: 'Plat indisponible : prolongation accordée.', extensionDays: 7 });
  expect(extended.resolution).toBe('EXTEND_VALIDITY');
  const after = await prisma.junaPurchase.findUniqueOrThrow({ where: { id: purchase.id } });
  expect(after.expiresAt.getTime() - before.expiresAt.getTime()).toBe(7 * 86400000);
  const held = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
  expect(held.status).toBe('ACCEPTED');
  expect(held.junaPayoutBlockedAt).not.toBeNull();

  const replay = await ticketService.resolve(ticket.id, adminUserId, 'ADMIN', { action: 'EXTEND_VALIDITY', note: 'Rejeu', extensionDays: 7 });
  expect(replay.id).toBe(extended.id);
  expect((await prisma.junaPurchase.findUniqueOrThrow({ where: { id: purchase.id } })).expiresAt).toEqual(after.expiresAt);
});

test('resolveTicketSchema exige extensionDays pour une prolongation', () => {
  expect(resolveTicketSchema.safeParse({ action: 'EXTEND_VALIDITY', note: 'Sans jours' }).success).toBe(false);
  expect(resolveTicketSchema.safeParse({ action: 'EXTEND_VALIDITY', note: 'Avec jours', extensionDays: 5 }).success).toBe(true);
});

test('un plat devenu indisponible est signalé sur le pass, reste figé dans les droits achetés, et ne consomme aucun crédit', async () => {
  const purchase = await makePurchase(clientUserId);
  const mine = await junaPurchaseService.getById(purchase.id, clientUserId);
  const itemsBefore = mine.checkout.itemsSnapshot as Array<{ mealId: string; available: boolean }>;
  expect(itemsBefore.find((i) => i.mealId === mealId)?.available).toBe(true);

  await prisma.meal.update({ where: { id: mealId }, data: { isActive: false } });
  try {
    const refreshed = await junaPurchaseService.getById(purchase.id, clientUserId);
    const items = refreshed.checkout.itemsSnapshot as Array<{ mealId: string; available: boolean }>;
    expect(items.find((i) => i.mealId === mealId)?.available).toBe(false);
    // Toujours dans la sélection figée malgré l'indisponibilité.
    expect(items.some((i) => i.mealId === mealId)).toBe(true);

    await expect(junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: purchase.id })))
      .rejects.toMatchObject({ code: 'JUNA_MEAL_UNAVAILABLE' });
    expect((await prisma.junaPurchase.findUniqueOrThrow({ where: { id: purchase.id } })).mealsRemaining).toBe(10);

    const list = await junaPurchaseService.listForUser(clientUserId);
    const same = list.find((p) => p.id === purchase.id)!;
    const sameItems = same.checkout.itemsSnapshot as Array<{ mealId: string; available: boolean }>;
    expect(sameItems.find((i) => i.mealId === mealId)?.available).toBe(false);
  } finally {
    await prisma.meal.update({ where: { id: mealId }, data: { isActive: true } });
  }
});

test('un retrait décidé par Juna (retiré de l\'offre) ne change ni la disponibilité ni les droits d\'un pass déjà acheté', async () => {
  const purchase = await makePurchase(clientUserId);
  await junaOfferService.addItem(offerId, otherMealId);
  try {
    await junaOfferService.removeItem(offerId, mealId);
    const mine = await junaPurchaseService.getById(purchase.id, clientUserId);
    const items = mine.checkout.itemsSnapshot as Array<{ mealId: string; available: boolean }>;
    expect(items.find((i) => i.mealId === mealId)?.available).toBe(true);
    expect(items.some((i) => i.mealId === otherMealId)).toBe(false);
    const order = await junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: purchase.id }));
    expect(order.status).toBe('PENDING');
  } finally {
    await junaOfferService.addItem(offerId, mealId);
    await junaOfferService.removeItem(offerId, otherMealId);
  }
});

test('les montants Juna doivent être des entiers en base, jamais ceux des abonnements', async () => {
  const purchase = await makePurchase(clientUserId);
  const order = await junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: purchase.id }));
  await expect(
    prisma.order.update({ where: { id: order.id }, data: { amount: order.amount + 0.5 } })
  ).rejects.toMatchObject({ message: expect.stringContaining('juna_order_amounts_are_whole_fcfa') });

  const subOrder = await prisma.order.create({ data: {
    userId: clientUserId, orderNumber: `SUB-FLOAT-${randomUUID()}`, amount: 1234.56, providerAmount: 1000.25,
    deliveryMethod: 'PICKUP', status: 'CANCELLED',
  } });
  expect((await prisma.order.findUniqueOrThrow({ where: { id: subOrder.id } })).amount).toBe(1234.56);
  await prisma.order.delete({ where: { id: subOrder.id } });
});


test.each([undefined, 0, -1, 1.5, 366, NaN, Infinity])('le service refuse une prolongation invalide (%s) sans modifier le pass', async extensionDays => {
  const { order, purchase } = await acceptedOrder();
  const ticket = await ticketService.create(clientUserId, claimData(order.id));
  await expect(ticketService.resolve(ticket.id, adminUserId, 'ADMIN', { action: 'EXTEND_VALIDITY', note: 'Test', extensionDays }))
    .rejects.toMatchObject({ code: 'INVALID_EXTENSION_DAYS' });
  expect((await prisma.junaPurchase.findUniqueOrThrow({ where: { id: purchase.id } })).expiresAt).toEqual(purchase.expiresAt);
});

test.each(['CONFIRM_RECEIVED', 'CANCEL_ORDER'] as const)('une prolongation autorise ensuite une décision %s sans prolonger une deuxième fois', async action => {
  const { order, purchase } = await acceptedOrder();
  const ticket = await ticketService.create(clientUserId, claimData(order.id));
  await ticketService.resolve(ticket.id, adminUserId, 'ADMIN', { action: 'EXTEND_VALIDITY', note: 'Prolongation', extensionDays: 7 });
  const extended = await prisma.junaPurchase.findUniqueOrThrow({ where: { id: purchase.id } });
  const audit = await prisma.ticketMessage.findFirstOrThrow({ where: { ticketId: ticket.id } });
  expect(audit.attachments).toMatchObject({ extensionDays: 7, previousExpiresAt: purchase.expiresAt.toISOString(), expiresAt: extended.expiresAt.toISOString() });
  await ticketService.resolve(ticket.id, adminUserId, 'ADMIN', { action, note: 'Décision finale' });
  const updated = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
  expect(updated.status).toBe(action === 'CONFIRM_RECEIVED' ? 'COMPLETED' : 'CANCELLED');
  expect(updated.junaPayoutBlockedAt).toBeNull();
  expect((await prisma.junaPurchase.findUniqueOrThrow({ where: { id: purchase.id } })).expiresAt).toEqual(extended.expiresAt);
});

test('listForAdmin filtre par statut, restaurant et numéro, et isole chaque restaurant', async () => {
  const purchase = await makePurchase(clientUserId);
  const order = await junaOrderService.create(clientUserId, orderInput({ junaPurchaseId: purchase.id }));

  const byNumber = await junaOrderService.listForAdmin({ search: order.orderNumber });
  expect(byNumber.items.some((o) => o.id === order.id)).toBe(true);
  expect(byNumber.items.every((o) => (o.user as unknown as { email: string }).email)).toBe(true);

  const byStatus = await junaOrderService.listForAdmin({ status: 'PENDING', providerId });
  expect(byStatus.items.some((o) => o.id === order.id)).toBe(true);
  expect(byStatus.items.every((o) => o.status === 'PENDING')).toBe(true);

  const otherRestaurant = await junaOrderService.listForAdmin({ providerId: otherProviderId });
  expect(otherRestaurant.items.some((o) => o.id === order.id)).toBe(false);

  expect(byNumber.page).toBe(1);
  expect(typeof byNumber.totalPages).toBe('number');
});
