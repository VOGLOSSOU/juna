import { cleanupJunaFixtureEmails } from './helpers/juna-email-cleanup';
import { randomUUID } from 'crypto';
import prisma from '@/config/database';
import feexPayService, { FeexPayRequestError } from '@/services/feexpay.service';
import junaOfferService from '@/services/juna-offer.service';
import checkoutService from '@/services/juna-checkout.service';
import junaPayoutLotService from '@/services/juna-payout-lot.service';
import { buildJunaOrderMealSnapshot } from '@/utils/juna-order-snapshot.util';

jest.mock('@/services/feexpay.service', () => ({
  ...jest.requireActual('@/services/feexpay.service'),
  __esModule: true,
  default: {
    initiatePayout: jest.fn(),
    getPayoutStatus: jest.fn(),
    findPayoutReference: jest.fn(),
  },
}));
const gateway = jest.mocked(feexPayService);

let clientUserId: string, providerUserId: string, providerId: string, countryId: string, cityId: string, mealId: string, offerId: string, purchaseId: string;
const adminId = randomUUID();

async function makeCompletedOrder(providerAmount: number, overrides: Partial<{ junaPayoutBlockedAt: Date | null }> = {}) {
  const meal = await prisma.meal.findUniqueOrThrow({ where: { id: mealId }, include: { provider: true } });
  const quantity = 1;
  const snapshot = buildJunaOrderMealSnapshot(meal, quantity);
  return prisma.order.create({
    data: {
      userId: clientUserId,
      junaPurchaseId: purchaseId,
      mealId,
      orderNumber: `JUNA-LOT-${randomUUID()}`,
      amount: snapshot.mealUnitPriceSnapshot * quantity,
      providerAmount,
      junaCommissionAmount: snapshot.mealUnitPriceSnapshot * quantity - providerAmount,
      deliveryMethod: 'PICKUP',
      junaClientRequestId: randomUUID(),
      status: 'COMPLETED',
      completedAt: new Date(),
      receivedConfirmedAt: new Date(),
      receivedConfirmedBy: 'CLIENT',
      junaAutoConfirmBlockedAt: null,
      junaPayoutBlockedAt: overrides.junaPayoutBlockedAt ?? null,
      ...snapshot,
    },
  });
}

beforeAll(async () => {
  clientUserId = randomUUID();
  providerUserId = randomUUID();
  await prisma.user.createMany({
    data: [clientUserId, providerUserId].map((id) => ({
      id, email: `${id}@test.local`, name: 'Juna Payout Lot Test', password: 'unused', isVerified: true,
    })),
  });
  countryId = (await prisma.country.create({ data: { code: randomUUID().slice(0, 8), translations: { fr: 'Test' } } })).id;
  cityId = (await prisma.city.create({ data: { countryId, name: 'Test' } })).id;
  providerId = (
    await prisma.provider.create({
      data: {
        userId: providerUserId, businessName: 'Resto Lot Test', businessAddress: 'Test', cityId,
        logo: 'https://example.invalid/a.jpg', status: 'APPROVED',
        payoutPhoneNumber: '2290166000000', payoutNetwork: 'MTN',
      },
    })
  ).id;
  mealId = (await prisma.meal.create({ data: { providerId, name: 'Riz au gras', description: 'Riz, viande', price: 2000, mealType: 'LUNCH', imageUrl: 'https://example.invalid/riz.jpg' } })).id;
  const offer = await junaOfferService.create({ name: `Juna Lot Test ${randomUUID().slice(0, 8)}`, price: 6000, mealsIncluded: 10, mealType: 'LUNCH', validityDays: 21, bonusMeals: 0, isActive: false });
  await junaOfferService.addItem(offer.id, mealId);
  await junaOfferService.update(offer.id, { isActive: true });
  offerId = offer.id;
  const checkout = await checkoutService.prepare(clientUserId, offerId, randomUUID());
  const now = new Date();
  purchaseId = (await prisma.junaPurchase.create({ data: {
    userId: clientUserId, offerId, checkoutId: checkout.id, mealsTotal: 10, mealsRemaining: 10,
    purchasedAt: now, expiresAt: new Date(now.getTime() + 21 * 86400000),
  } })).id;
});

afterAll(async () => {
  await cleanupJunaFixtureEmails([clientUserId], [providerId]);
  await prisma.payoutOrder.deleteMany({ where: { order: { userId: clientUserId } } });
  await prisma.payout.deleteMany({ where: { providerId } });
  await prisma.order.deleteMany({ where: { userId: clientUserId } });
  await prisma.junaPurchase.deleteMany({ where: { userId: clientUserId } });
  await prisma.junaCheckout.deleteMany({ where: { userId: clientUserId } });
  await prisma.junaOfferItem.deleteMany({ where: { mealId } });
  await prisma.junaOffer.deleteMany({ where: { id: offerId } });
  await prisma.meal.deleteMany({ where: { providerId } });
  await prisma.provider.delete({ where: { id: providerId } });
  await prisma.city.delete({ where: { id: cityId } });
  await prisma.country.delete({ where: { id: countryId } });
  await prisma.user.deleteMany({ where: { id: { in: [clientUserId, providerUserId] } } });
  await prisma.$disconnect();
});

beforeEach(() => {
  jest.clearAllMocks();
  gateway.initiatePayout.mockReset();
  gateway.getPayoutStatus.mockReset();
  gateway.findPayoutReference.mockReset();
});

test('createLot regroupe les commandes dues, recalcule le total depuis la base, et chacune n\'appartient qu\'à un seul lot', async () => {
  const a = await makeCompletedOrder(1900);
  const b = await makeCompletedOrder(2850);
  const due = await junaPayoutLotService.listDue(providerId);
  expect(due.orders.map((o) => o.id).sort()).toEqual([a.id, b.id].sort());
  expect(due.total).toBe(4750);

  const lot = await junaPayoutLotService.createLot(providerId);
  expect(lot.amount).toBe(4750);
  expect(lot.payoutOrders).toHaveLength(2);
  expect(lot.payoutOrders.map((po) => po.orderId).sort()).toEqual([a.id, b.id].sort());

  const afterCreate = await junaPayoutLotService.listDue(providerId);
  expect(afterCreate.orders).toHaveLength(0);
  await expect(junaPayoutLotService.createLot(providerId)).rejects.toMatchObject({ code: 'JUNA_PAYOUT_LOT_EMPTY' });
});

test('une commande déjà affectée à un lot ne redevient jamais due, même si ce lot échoue', async () => {
  const order = await makeCompletedOrder(1800);
  const lot = await junaPayoutLotService.createLot(providerId);
  await prisma.payout.update({ where: { id: lot.id }, data: { status: 'FAILED', needsReview: true, reviewReason: 'PAYOUT_REJECTED' } });
  const due = await junaPayoutLotService.listDue(providerId);
  expect(due.orders.some((o) => o.id === order.id)).toBe(false);
  await expect(junaPayoutLotService.createLot(providerId)).rejects.toMatchObject({ code: 'JUNA_PAYOUT_LOT_EMPTY' });
});

test('une commande bloquée par une réclamation n\'est jamais incluse dans un lot', async () => {
  const blocked = await makeCompletedOrder(2000, { junaPayoutBlockedAt: new Date() });
  const due = await junaPayoutLotService.listDue(providerId);
  expect(due.orders.some((o) => o.id === blocked.id)).toBe(false);
  await expect(junaPayoutLotService.createLot(providerId)).rejects.toMatchObject({ code: 'JUNA_PAYOUT_LOT_EMPTY' });
  // Supprimée plutôt que débloquée : rester bloquée pour de vrai évite de
  // fausser le total des lots créés par les tests suivants sur ce restaurant.
  await prisma.order.delete({ where: { id: blocked.id } });
});

test('triggerLot envoie réellement le virement, vérifie le succès, et un rejeu n\'appelle plus jamais FeexPay', async () => {
  const order = await makeCompletedOrder(2200);
  const lot = await junaPayoutLotService.createLot(providerId);
  const reference = randomUUID();
  gateway.initiatePayout.mockResolvedValueOnce({ reference, status: 'PENDING' } as any);
  gateway.getPayoutStatus.mockResolvedValueOnce({ reference, status: 'SUCCESSFUL', amount: 2200, phoneNumber: '2290166000000', callback_info: lot.id } as any);

  await junaPayoutLotService.triggerLot(lot.id, adminId);
  const settled = await prisma.payout.findUniqueOrThrow({ where: { id: lot.id } });
  expect(settled.status).toBe('SUCCESS');
  expect(settled.mode).toBe('TRIGGERED');
  expect(settled.adminActorId).toBe(adminId);
  expect(settled.paidAt).not.toBeNull();
  expect(await prisma.junaEmailDelivery.count({ where: { eventKey: { startsWith: `JUNA_PAYOUT:${lot.id}:` } } })).toBe(2);
  expect(gateway.initiatePayout).toHaveBeenCalledTimes(1);
  expect(gateway.initiatePayout.mock.calls[0][1]).toMatchObject({ amount: 2200, phoneNumber: '2290166000000' });

  await expect(junaPayoutLotService.triggerLot(lot.id, adminId)).rejects.toMatchObject({ code: 'PAYOUT_ALREADY_ATTEMPTED' });
  expect(gateway.initiatePayout).toHaveBeenCalledTimes(1);
  void order;
});

test('confirmManualLot enregistre un règlement externe sans jamais appeler FeexPay, référence obligatoire', async () => {
  await makeCompletedOrder(1500);
  const lot = await junaPayoutLotService.createLot(providerId);
  const confirmed = await junaPayoutLotService.confirmManualLot(lot.id, adminId, { reference: 'CASH-0001', note: 'Payé en espèces au restaurant' });
  expect(confirmed.status).toBe('SUCCESS');
  expect(confirmed.mode).toBe('MANUAL');
  expect(confirmed.manualReference).toBe('CASH-0001');
  expect(confirmed.adminActorId).toBe(adminId);
  expect(gateway.initiatePayout).not.toHaveBeenCalled();

  await expect(junaPayoutLotService.confirmManualLot(lot.id, adminId, { reference: 'CASH-0002' })).rejects.toMatchObject({ code: 'PAYOUT_ATTEMPT_IN_PROGRESS' });
});

test('le déclenchement est refusé si une commande du lot est bloquée entre la création du lot et l\'action admin', async () => {
  const order = await makeCompletedOrder(1700);
  const lot = await junaPayoutLotService.createLot(providerId);
  await prisma.order.update({ where: { id: order.id }, data: { junaPayoutBlockedAt: new Date() } });
  await expect(junaPayoutLotService.triggerLot(lot.id, adminId)).rejects.toMatchObject({ code: 'JUNA_PAYOUT_LOT_NEEDS_REVIEW' });
  expect(gateway.initiatePayout).not.toHaveBeenCalled();
  const untouched = await prisma.payout.findUniqueOrThrow({ where: { id: lot.id } });
  expect(untouched.status).toBe('PENDING');
  await prisma.order.update({ where: { id: order.id }, data: { junaPayoutBlockedAt: null } });
});

test('la réconciliation ne reprend que les lots explicitement déclenchés, jamais un lot fraîchement créé', async () => {
  await makeCompletedOrder(2100);
  const lot = await junaPayoutLotService.createLot(providerId);
  await prisma.payout.update({ where: { id: lot.id }, data: { createdAt: new Date(Date.now() - 120000), lastCheckedAt: null } });

  await junaPayoutLotService.reconcilePendingLots();
  expect(gateway.initiatePayout).not.toHaveBeenCalled();
  const stillUntouched = await prisma.payout.findUniqueOrThrow({ where: { id: lot.id } });
  expect(stillUntouched.status).toBe('PENDING');
  expect(stillUntouched.mode).toBe('MANUAL');
});

test('la réconciliation reprend un lot déclenché mais jamais réellement envoyé (crash juste après)', async () => {
  const order = await makeCompletedOrder(1950);
  const lot = await junaPayoutLotService.createLot(providerId);
  await prisma.payout.update({ where: { id: lot.id }, data: { mode: 'TRIGGERED', adminActorId: adminId, createdAt: new Date(Date.now() - 120000) } });

  const reference = randomUUID();
  gateway.initiatePayout.mockResolvedValueOnce({ reference, status: 'PENDING' } as any);
  gateway.getPayoutStatus.mockResolvedValueOnce({ reference, status: 'SUCCESSFUL', amount: 1950, phoneNumber: '2290166000000', callback_info: lot.id } as any);

  await junaPayoutLotService.reconcilePendingLots();
  const settled = await prisma.payout.findUniqueOrThrow({ where: { id: lot.id } });
  expect(settled.status).toBe('SUCCESS');
  expect(gateway.initiatePayout).toHaveBeenCalledTimes(1);
  void order;
});

test('crash recovery rechecks claims before the first send of an authorized lot', async () => {
  const order = await makeCompletedOrder(2050);
  const lot = await junaPayoutLotService.createLot(providerId);
  await prisma.payout.update({ where: { id: lot.id }, data: {
    mode: 'TRIGGERED', adminActorId: adminId, createdAt: new Date(Date.now() - 120000),
  } });
  await prisma.order.update({ where: { id: order.id }, data: { junaPayoutBlockedAt: new Date() } });
  await junaPayoutLotService.reconcilePendingLots();
  expect(gateway.initiatePayout).not.toHaveBeenCalled();
  expect((await prisma.payout.findUniqueOrThrow({ where: { id: lot.id } })).status).toBe('PENDING');
});

test('a lost initiation response is reconciled from history without sending another transfer', async () => {
  await makeCompletedOrder(2150);
  const lot = await junaPayoutLotService.createLot(providerId);
  gateway.initiatePayout.mockRejectedValueOnce(new Error('Simulated timeout'));
  await junaPayoutLotService.triggerLot(lot.id, adminId);
  expect((await prisma.payout.findUniqueOrThrow({ where: { id: lot.id } })).status).toBe('PROCESSING');
  await prisma.payout.update({ where: { id: lot.id }, data: {
    createdAt: new Date(Date.now() - 120000), lastCheckedAt: null,
  } });
  const reference = randomUUID();
  gateway.findPayoutReference.mockResolvedValueOnce(reference);
  gateway.getPayoutStatus.mockResolvedValueOnce({ reference, status: 'SUCCESSFUL', amount: 2150,
    phoneNumber: '2290166000000', callback_info: lot.id } as any);
  await junaPayoutLotService.reconcilePendingLots();
  expect(gateway.initiatePayout).toHaveBeenCalledTimes(1);
  expect((await prisma.payout.findUniqueOrThrow({ where: { id: lot.id } })).status).toBe('SUCCESS');
});

test('manual confirmation cannot overwrite an in-flight FeexPay send', async () => {
  await makeCompletedOrder(2250);
  const lot = await junaPayoutLotService.createLot(providerId);
  let sent!: () => void, release!: () => void;
  const started = new Promise<void>(resolve => { sent = resolve; });
  const resume = new Promise<void>(resolve => { release = resolve; });
  const reference = randomUUID();
  gateway.initiatePayout.mockImplementationOnce(async () => {
    sent(); await resume;
    return { reference, status: 'PENDING' } as any;
  });
  gateway.getPayoutStatus.mockResolvedValueOnce({ reference, status: 'SUCCESSFUL', amount: 2250,
    phoneNumber: '2290166000000', callback_info: lot.id } as any);
  const trigger = junaPayoutLotService.triggerLot(lot.id, adminId);
  try {
    await started;
    await expect(junaPayoutLotService.confirmManualLot(lot.id, adminId, { reference: 'EXTERNAL-DO-NOT-OVERWRITE' }))
      .rejects.toMatchObject({ code: 'PAYOUT_ATTEMPT_IN_PROGRESS' });
  } finally { release(); await trigger; }
  expect(gateway.initiatePayout).toHaveBeenCalledTimes(1);
  const saved = await prisma.payout.findUniqueOrThrow({ where: { id: lot.id } });
  expect(saved.status).toBe('SUCCESS');
  expect(saved.mode).toBe('TRIGGERED');
});

test('manual settlement rejects partial and excessive amounts without erasing the debt', async () => {
  await makeCompletedOrder(950);
  const lot = await junaPayoutLotService.createLot(providerId);
  for (const amount of [1, lot.amount + 1]) {
    await expect(junaPayoutLotService.confirmManualLot(lot.id, adminId, { amount, reference: 'INVALID' }))
      .rejects.toMatchObject({ code: 'JUNA_PAYOUT_AMOUNT_MISMATCH' });
  }
  expect((await prisma.payout.findUniqueOrThrow({ where: { id: lot.id } })).status).toBe('PENDING');
  expect(await prisma.junaEmailDelivery.count({ where: { eventKey: { startsWith: `JUNA_PAYOUT:${lot.id}:` } } })).toBe(0);
  await junaPayoutLotService.confirmManualLot(lot.id, adminId, { amount: lot.amount, reference: 'EXACT' });
  expect(await prisma.junaEmailDelivery.count({ where: { eventKey: { startsWith: `JUNA_PAYOUT:${lot.id}:` } } })).toBe(2);
  expect(await prisma.notification.count({ where: { eventKey: `JUNA_PAYOUT:${lot.id}:${providerUserId}` } })).toBe(1);
});

test('history lookup uses the real initiation time even for a lot created days earlier', async () => {
  await makeCompletedOrder(950);
  const lot = await junaPayoutLotService.createLot(providerId);
  await prisma.payout.update({ where: { id: lot.id }, data: { createdAt: new Date(Date.now() - 7 * 86400000) } });
  const before = Date.now();
  gateway.initiatePayout.mockRejectedValueOnce(new Error('Ambiguous network timeout'));
  await junaPayoutLotService.triggerLot(lot.id, adminId);
  const started = await prisma.payout.findUniqueOrThrow({ where: { id: lot.id } });
  expect(started.attemptStartedAt!.getTime()).toBeGreaterThanOrEqual(before);
  gateway.findPayoutReference.mockResolvedValue(null);
  await junaPayoutLotService.reconcilePendingLots();
  expect(gateway.findPayoutReference).toHaveBeenCalledWith(lot.id, started.attemptStartedAt);
  expect((await prisma.payout.findUniqueOrThrow({ where: { id: lot.id } })).attemptStartedAt).toEqual(started.attemptStartedAt);
  expect(gateway.initiatePayout).toHaveBeenCalledTimes(1);
});

test('legacy ambiguous lot without initiation time requires review without another transfer', async () => {
  await makeCompletedOrder(950);
  const lot = await junaPayoutLotService.createLot(providerId);
  await prisma.payout.update({ where: { id: lot.id }, data: { mode: 'TRIGGERED', status: 'PROCESSING', createdAt: new Date(Date.now() - 120000) } });
  await junaPayoutLotService.reconcilePendingLots();
  expect((await prisma.payout.findUniqueOrThrow({ where: { id: lot.id } })).reviewReason).toBe('INITIATION_TIME_UNKNOWN');
  expect(gateway.initiatePayout).not.toHaveBeenCalled();
});


test('an explicit retry after a certain rejection starts a new attempt and can settle the same lot', async () => {
  await makeCompletedOrder(950);
  const lot = await junaPayoutLotService.createLot(providerId);
  gateway.initiatePayout.mockRejectedValueOnce(new FeexPayRequestError(true, { status: 400 }));
  await junaPayoutLotService.triggerLot(lot.id, adminId);
  expect((await prisma.payout.findUniqueOrThrow({ where: { id: lot.id } })).status).toBe('FAILED');
  await prisma.payout.update({ where: { id: lot.id }, data: { attemptStartedAt: new Date(0) } });
  const reference = randomUUID();
  gateway.initiatePayout.mockResolvedValueOnce({ reference, status: 'PENDING' } as any);
  gateway.getPayoutStatus.mockResolvedValueOnce({ reference, status: 'SUCCESSFUL', amount: lot.amount, phoneNumber: '2290166000000', callback_info: lot.id } as any);
  await junaPayoutLotService.triggerLot(lot.id, adminId);
  const settled = await prisma.payout.findUniqueOrThrow({ where: { id: lot.id } });
  expect(settled.status).toBe('SUCCESS');
  expect(settled.attemptStartedAt!.getTime()).toBeGreaterThan(0);
  expect(gateway.initiatePayout).toHaveBeenCalledTimes(2);
});
