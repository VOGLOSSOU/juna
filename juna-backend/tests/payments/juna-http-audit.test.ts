import { cleanupJunaFixtureEmails } from './helpers/juna-email-cleanup';
import { randomUUID } from 'crypto';
import express from 'express';
import request from 'supertest';
import prisma from '@/config/database';
import feexPayService from '@/services/feexpay.service';
import adminRoutes from '@/routes/admin.routes';
import junaRoutes from '@/routes/juna.routes';
import ticketRoutes from '@/routes/ticket.routes';
import orderRoutes from '@/routes/order.routes';
import { errorHandler } from '@/middlewares/error.middleware';
import { generateAccessToken } from '@/utils/jwt.util';
import junaEventService from '@/services/juna-event.service';

// Clôture HTTP de bout en bout : routes admin, parcours complet, rejeux,
// isolation entre utilisateurs/restaurants, plats indisponibles et
// EXTEND_VALIDITY — avec FeexPay et Brevo simulés, aucun débit/envoi réel.
jest.mock('@/services/feexpay.service', () => ({
  ...jest.requireActual('@/services/feexpay.service'),
  __esModule: true,
  default: {
    assertConfigured: jest.fn(),
    requestToPay: jest.fn(),
    getDepositStatus: jest.fn(),
    findReference: jest.fn(),
    initiatePayout: jest.fn(),
    getPayoutStatus: jest.fn(),
    findPayoutReference: jest.fn(),
  },
}));
const gateway = jest.mocked(feexPayService);

const mockMail = jest.fn();
jest.mock('@getbrevo/brevo', () => ({
  BrevoClient: jest.fn().mockImplementation(() => ({
    transactionalEmails: { sendTransacEmail: (...args: unknown[]) => mockMail(...args) },
  })),
}));

const app = express();
app.use(express.json());
app.use('/admin', adminRoutes);
app.use('/juna', junaRoutes);
app.use('/tickets', ticketRoutes);
app.use('/orders', orderRoutes);
app.use(errorHandler);

const auth = (userId: string, role: 'USER' | 'ADMIN' | 'PROVIDER' | 'SUPER_ADMIN' = 'USER') => ({
  Authorization: `Bearer ${generateAccessToken({ userId, email: `${userId}@test.local`, role: role as any })}`,
});

let countryId: string, cityId: string;
let clientUserId: string, otherClientUserId: string, adminUserId: string, otherUserId: string;
let providerAUserId: string, providerAId: string, providerBUserId: string, providerBId: string;
let mealAId: string, mealBId: string;
let offerId: string;

async function makeProvider(businessName: string) {
  const userId = randomUUID();
  await prisma.user.create({ data: { id: userId, email: `${userId}@test.local`, name: businessName, password: 'unused', isVerified: true } });
  const providerId = (await prisma.provider.create({ data: {
    userId, businessName, businessAddress: 'Test', cityId, logo: 'https://example.invalid/a.jpg',
    status: 'APPROVED', acceptsDelivery: true, acceptsPickup: true,
    payoutPhoneNumber: '2290166000000', payoutNetwork: 'MTN',
  } })).id;
  return { userId, providerId };
}

beforeAll(async () => {
  clientUserId = randomUUID();
  otherClientUserId = randomUUID();
  adminUserId = randomUUID();
  otherUserId = randomUUID();
  await prisma.user.createMany({ data: [clientUserId, otherClientUserId, otherUserId].map((id) => ({
    id, email: `${id}@test.local`, name: 'Juna HTTP Audit', password: 'unused', isVerified: true,
  })) });
  await prisma.user.create({ data: { id: adminUserId, email: `${adminUserId}@test.local`, name: 'Admin', password: 'unused', role: 'ADMIN', isVerified: true } });
  countryId = (await prisma.country.create({ data: { code: randomUUID().slice(0, 8), translations: { fr: 'Test' } } })).id;
  cityId = (await prisma.city.create({ data: { countryId, name: 'Test' } })).id;

  const a = await makeProvider('Resto A');
  providerAUserId = a.userId; providerAId = a.providerId;
  const b = await makeProvider('Resto B');
  providerBUserId = b.userId; providerBId = b.providerId;

  mealAId = (await prisma.meal.create({ data: { providerId: providerAId, name: 'Riz au gras', description: 'Riz, viande', price: 2000, mealType: 'LUNCH', imageUrl: 'https://example.invalid/riz.jpg' } })).id;
  mealBId = (await prisma.meal.create({ data: { providerId: providerBId, name: 'Poulet braisé', description: 'Poulet', price: 2500, mealType: 'LUNCH', imageUrl: 'https://example.invalid/poulet.jpg' } })).id;
});

afterAll(async () => {
  await cleanupJunaFixtureEmails([clientUserId, otherClientUserId], [providerAId, providerBId]);
  await prisma.ticketMessage.deleteMany({ where: { ticket: { userId: { in: [clientUserId, otherClientUserId] } } } });
  await prisma.supportTicket.deleteMany({ where: { userId: { in: [clientUserId, otherClientUserId] } } });
  // Jamais un deleteMany({}) global : la file d'emails est partagée avec les
  // suites exécutées en parallèle, un autre fichier peut y écrire en ce moment.
  await prisma.notification.deleteMany({ where: { userId: { in: [clientUserId, otherClientUserId, providerAUserId, providerBUserId] } } });
  await prisma.payoutOrder.deleteMany({ where: { order: { userId: { in: [clientUserId, otherClientUserId] } } } });
  await prisma.payout.deleteMany({ where: { providerId: { in: [providerAId, providerBId] } } });
  await prisma.junaCreditMovement.deleteMany({ where: { purchase: { userId: { in: [clientUserId, otherClientUserId] } } } });
  await prisma.order.deleteMany({ where: { userId: { in: [clientUserId, otherClientUserId] } } });
  await prisma.junaPurchase.deleteMany({ where: { userId: { in: [clientUserId, otherClientUserId] } } });
  await prisma.junaCheckout.deleteMany({ where: { userId: { in: [clientUserId, otherClientUserId] } } });
  if (offerId) {
    await prisma.junaOfferItem.deleteMany({ where: { offerId } });
    await prisma.junaOffer.deleteMany({ where: { id: offerId } });
  }
  await prisma.meal.deleteMany({ where: { providerId: { in: [providerAId, providerBId] } } });
  await prisma.provider.deleteMany({ where: { id: { in: [providerAId, providerBId] } } });
  await prisma.city.delete({ where: { id: cityId } });
  await prisma.country.delete({ where: { id: countryId } });
  await prisma.user.deleteMany({ where: { id: { in: [clientUserId, otherClientUserId, adminUserId, otherUserId, providerAUserId, providerBUserId] } } });
  await prisma.$disconnect();
});

beforeEach(() => {
  jest.clearAllMocks();
  gateway.requestToPay.mockReset();
  gateway.getDepositStatus.mockReset();
  gateway.findReference.mockReset();
  gateway.initiatePayout.mockReset();
  gateway.getPayoutStatus.mockReset();
  gateway.findPayoutReference.mockReset();
  process.env.PAYMENT_NOTIFICATIONS_ENABLED = 'true';
  process.env.BREVO_API_KEY = 'test-not-a-real-key';
  mockMail.mockResolvedValue({ messageId: 'accepted' });
});

afterEach(() => {
  process.env.PAYMENT_NOTIFICATIONS_ENABLED = 'false';
  delete process.env.BREVO_API_KEY;
});

// --- A. Routes admin : JWT, rôles, isolation ---

test('les routes admin Juna exigent le rôle admin, jamais un client ou un restaurant', async () => {
  const offerBody = { name: 'Audit refus', price: 6000, mealsIncluded: 6, mealType: 'LUNCH', validityDays: 21, bonusMeals: 0, isActive: false };
  expect((await request(app).post('/admin/juna-offers').send(offerBody)).status).toBe(401);
  expect((await request(app).post('/admin/juna-offers').set(auth(clientUserId, 'USER')).send(offerBody)).status).toBe(403);
  expect((await request(app).post('/admin/juna-offers').set(auth(providerAUserId, 'PROVIDER')).send(offerBody)).status).toBe(403);
  expect((await request(app).get('/admin/juna-offers').set(auth(clientUserId, 'USER'))).status).toBe(403);
  expect((await request(app).get(`/admin/juna-payout-lots/due/${providerAId}`).set(auth(clientUserId, 'USER'))).status).toBe(403);
  expect((await request(app).post('/admin/juna-payout-lots').set(auth(clientUserId, 'USER')).send({ providerId: providerAId })).status).toBe(403);
});

test('un admin crée, publie et consulte une offre par HTTP ; une offre vide ne peut pas être publiée', async () => {
  const created = await request(app).post('/admin/juna-offers').set(auth(adminUserId, 'ADMIN')).send({
    name: `Audit HTTP ${randomUUID().slice(0, 8)}`, price: 6000, mealsIncluded: 10, mealType: 'LUNCH',
    validityDays: 21, bonusMeals: 0, isActive: false,
  });
  expect(created.status).toBe(201);
  offerId = created.body.data.id;
  expect(created.body.data.isActive).toBe(false);

  const publishEmpty = await request(app).patch(`/admin/juna-offers/${offerId}`).set(auth(adminUserId, 'ADMIN')).send({ isActive: true });
  expect(publishEmpty.status).toBe(400);
  expect(publishEmpty.body.error.code).toBe('JUNA_OFFER_EMPTY');

  const addItem = await request(app).post(`/admin/juna-offers/${offerId}/items`).set(auth(adminUserId, 'ADMIN')).send({ mealId: mealAId });
  expect(addItem.status).toBe(201);

  const publish = await request(app).patch(`/admin/juna-offers/${offerId}`).set(auth(adminUserId, 'ADMIN')).send({ isActive: true });
  expect(publish.status).toBe(200);
  expect(publish.body.data.isActive).toBe(true);

  const publicDetail = await request(app).get(`/juna/offers/${offerId}`);
  expect(publicDetail.status).toBe(200);
});

// --- B. Parcours complet : achat -> commande -> acceptation -> réception -> lot -> règlement ---

let journeyOrderId: string, journeyPurchaseId: string, journeyLotId: string;

test('parcours complet via HTTP avec FeexPay et Brevo simulés, notifications comprises', async () => {
  const clientRequestId = randomUUID();
  const depositReference = randomUUID();
  gateway.requestToPay.mockResolvedValueOnce({ reference: depositReference, status: 'SUCCESSFUL', amount: 6000 } as any);
  gateway.getDepositStatus.mockResolvedValueOnce({ reference: depositReference, status: 'SUCCESSFUL', amount: 6000 } as any);

  const purchase = await request(app).post(`/juna/offers/${offerId}/purchase`).set(auth(clientUserId, 'USER')).send({
    clientRequestId, phoneNumber: '+229 01 66 00 00 00', provider: 'MTN',
  });
  expect(purchase.status).toBe(200);
  expect(purchase.body.data.status).toBe('SUCCESS');
  journeyPurchaseId = purchase.body.data.purchaseId;
  expect(journeyPurchaseId).toBeTruthy();

  const order = await request(app).post('/juna/orders').set(auth(clientUserId, 'USER')).send({
    clientRequestId: randomUUID(), junaPurchaseId: journeyPurchaseId, mealId: mealAId, deliveryMethod: 'PICKUP',
  });
  expect(order.status).toBe(201);
  expect(order.body.data.status).toBe('PENDING');
  journeyOrderId = order.body.data.id;

  const accepted = await request(app).put(`/juna/orders/${journeyOrderId}/accept`).set(auth(providerAUserId, 'PROVIDER'));
  expect(accepted.status).toBe(200);
  expect(accepted.body.data.status).toBe('ACCEPTED');

  const received = await request(app).post(`/juna/orders/${journeyOrderId}/confirm-received`).set(auth(clientUserId, 'USER'));
  expect(received.status).toBe(200);
  expect(received.body.data.status).toBe('COMPLETED');

  const due = await request(app).get(`/admin/juna-payout-lots/due/${providerAId}`).set(auth(adminUserId, 'ADMIN'));
  expect(due.status).toBe(200);
  expect(due.body.data.orders.some((o: { id: string }) => o.id === journeyOrderId)).toBe(true);

  const lot = await request(app).post('/admin/juna-payout-lots').set(auth(adminUserId, 'ADMIN')).send({ providerId: providerAId });
  expect(lot.status).toBe(201);
  journeyLotId = lot.body.data.id;
  expect(lot.body.data.payoutOrders.some((po: { orderId: string }) => po.orderId === journeyOrderId)).toBe(true);

  const payoutReference = randomUUID();
  gateway.initiatePayout.mockResolvedValueOnce({ reference: payoutReference, status: 'PENDING' } as any);
  gateway.getPayoutStatus.mockResolvedValueOnce({ reference: payoutReference, status: 'SUCCESSFUL', amount: 1900, phoneNumber: '2290166000000', callback_info: journeyLotId } as any);

  const triggered = await request(app).post(`/admin/juna-payout-lots/${journeyLotId}/trigger`).set(auth(adminUserId, 'ADMIN'));
  expect(triggered.status).toBe(200);
  const settledLot = await request(app).get(`/admin/juna-payout-lots/${journeyLotId}`).set(auth(adminUserId, 'ADMIN'));
  expect(settledLot.body.data.status).toBe('SUCCESS');
  expect(settledLot.body.data.adminActorId).toBe(adminUserId);

  // eventKey = "<EVENEMENT>:<id>:<userId|'admin'>" (voir enqueue() dans juna-event.service.ts).
  // Livrées directement par id plutôt que via processPending() : la file est
  // globale et partagée avec les autres suites, son ordre ne doit jamais
  // conditionner la vérification de nos propres événements.
  const myDeliveries = await prisma.junaEmailDelivery.findMany({ where: { OR: [
    { eventKey: { startsWith: `JUNA_PURCHASE:${purchase.body.data.checkoutId}:` } },
    { eventKey: { startsWith: `JUNA_RECEIPT:${journeyOrderId}:` } },
    { eventKey: { startsWith: `JUNA_PAYOUT:${journeyLotId}:` } },
  ] } });
  expect(myDeliveries.filter((d) => d.eventKey.startsWith('JUNA_PURCHASE:'))).toHaveLength(2); // client + admin
  expect(myDeliveries.filter((d) => d.eventKey.startsWith('JUNA_RECEIPT:'))).toHaveLength(3); // client + restaurant + admin
  expect(myDeliveries.filter((d) => d.eventKey.startsWith('JUNA_PAYOUT:'))).toHaveLength(2); // restaurant + admin

  const sentBefore = mockMail.mock.calls.length;
  for (const delivery of myDeliveries) expect(await junaEventService.deliver(delivery.id)).toBe(true);
  expect(mockMail.mock.calls.length).toBe(sentBefore + myDeliveries.length);
  const stillPending = await prisma.junaEmailDelivery.count({ where: { id: { in: myDeliveries.map((d) => d.id) }, sentAt: null } });
  expect(stillPending).toBe(0);
});

// --- C. Rejeux ---

test('rejouer l\'achat avec le même jeton ne rappelle jamais FeexPay et renvoie le même pass', async () => {
  const clientRequestId = randomUUID();
  const reference = randomUUID();
  gateway.requestToPay.mockResolvedValueOnce({ reference, status: 'SUCCESSFUL', amount: 6000 } as any);
  gateway.getDepositStatus.mockResolvedValueOnce({ reference, status: 'SUCCESSFUL', amount: 6000 } as any);
  const first = await request(app).post(`/juna/offers/${offerId}/purchase`).set(auth(otherClientUserId, 'USER')).send({
    clientRequestId, phoneNumber: '+229 01 66 00 00 00', provider: 'MTN',
  });
  expect(first.body.data.status).toBe('SUCCESS');
  gateway.requestToPay.mockClear();
  const replay = await request(app).post(`/juna/offers/${offerId}/purchase`).set(auth(otherClientUserId, 'USER')).send({
    clientRequestId, phoneNumber: '+229 01 66 00 00 00', provider: 'MTN',
  });
  expect(replay.status).toBe(200);
  expect(replay.body.data.purchaseId).toBe(first.body.data.purchaseId);
  expect(gateway.requestToPay).not.toHaveBeenCalled();
});

test('rejouer la création de commande avec le même jeton ne consomme jamais un deuxième crédit', async () => {
  const input = { clientRequestId: randomUUID(), junaPurchaseId: journeyPurchaseId, mealId: mealAId, deliveryMethod: 'PICKUP' };
  const first = await request(app).post('/juna/orders').set(auth(clientUserId, 'USER')).send(input);
  expect(first.status).toBe(201);
  const purchaseAfterFirst = await prisma.junaPurchase.findUniqueOrThrow({ where: { id: journeyPurchaseId } });
  const replay = await request(app).post('/juna/orders').set(auth(clientUserId, 'USER')).send(input);
  expect(replay.status).toBe(201);
  expect(replay.body.data.id).toBe(first.body.data.id);
  const purchaseAfterReplay = await prisma.junaPurchase.findUniqueOrThrow({ where: { id: journeyPurchaseId } });
  expect(purchaseAfterReplay.mealsRemaining).toBe(purchaseAfterFirst.mealsRemaining);
});

test('redéclencher un lot déjà réglé est refusé, sans nouvel appel FeexPay', async () => {
  const replay = await request(app).post(`/admin/juna-payout-lots/${journeyLotId}/trigger`).set(auth(adminUserId, 'ADMIN'));
  expect(replay.status).toBe(400);
  expect(replay.body.error.code).toBe('PAYOUT_ALREADY_ATTEMPTED');
  expect(gateway.initiatePayout).not.toHaveBeenCalled();
});

// --- D. Isolation entre utilisateurs/restaurants et plats indisponibles ---

test('un pass appartenant à un autre client est introuvable par HTTP', async () => {
  const res = await request(app).get(`/juna/purchases/${journeyPurchaseId}`).set(auth(otherClientUserId, 'USER'));
  expect(res.status).toBe(404);
  const mine = await request(app).get(`/juna/purchases/${journeyPurchaseId}`).set(auth(clientUserId, 'USER'));
  expect(mine.status).toBe(200);
});

test('un restaurant ne voit ni n\'agit sur les commandes dues d\'un autre restaurant', async () => {
  const dueA = await request(app).get(`/admin/juna-payout-lots/due/${providerAId}`).set(auth(adminUserId, 'ADMIN'));
  const dueB = await request(app).get(`/admin/juna-payout-lots/due/${providerBId}`).set(auth(adminUserId, 'ADMIN'));
  expect(dueA.status).toBe(200);
  expect(dueB.status).toBe(200);
  expect(dueB.body.data.orders.some((o: { id: string }) => o.id === journeyOrderId)).toBe(false);
  const forbidden = await request(app).get(`/juna/orders/${journeyOrderId}`).set(auth(providerBUserId, 'PROVIDER'));
  expect(forbidden.status).toBe(403);
});

test('commander un plat devenu indisponible est refusé par HTTP, sans consommer de crédit', async () => {
  await prisma.meal.update({ where: { id: mealAId }, data: { isActive: false } });
  try {
    const before = await prisma.junaPurchase.findUniqueOrThrow({ where: { id: journeyPurchaseId } });
    const res = await request(app).post('/juna/orders').set(auth(clientUserId, 'USER')).send({
      clientRequestId: randomUUID(), junaPurchaseId: journeyPurchaseId, mealId: mealAId, deliveryMethod: 'PICKUP',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('JUNA_MEAL_UNAVAILABLE');
    const after = await prisma.junaPurchase.findUniqueOrThrow({ where: { id: journeyPurchaseId } });
    expect(after.mealsRemaining).toBe(before.mealsRemaining);
    const purchaseView = await request(app).get(`/juna/purchases/${journeyPurchaseId}`).set(auth(clientUserId, 'USER'));
    const items = purchaseView.body.data.checkout.itemsSnapshot as Array<{ mealId: string; available: boolean }>;
    expect(items.find((i) => i.mealId === mealAId)?.available).toBe(false);
  } finally {
    await prisma.meal.update({ where: { id: mealAId }, data: { isActive: true } });
  }
});

// --- E. EXTEND_VALIDITY par HTTP ---

let extensionTicketId: string, extensionPurchaseId: string;

test('EXTEND_VALIDITY : admin uniquement, durée entière positive et bornée, décision auditée', async () => {
  const extensionRef = randomUUID();
  gateway.requestToPay.mockResolvedValueOnce({ reference: extensionRef, status: 'SUCCESSFUL', amount: 6000 } as any);
  gateway.getDepositStatus.mockResolvedValueOnce({ reference: extensionRef, status: 'SUCCESSFUL', amount: 6000 } as any);
  const purchase = await request(app).post(`/juna/offers/${offerId}/purchase`).set(auth(otherClientUserId, 'USER')).send({
    clientRequestId: randomUUID(), phoneNumber: '+229 01 66 00 00 00', provider: 'MTN',
  });
  extensionPurchaseId = purchase.body.data.purchaseId;
  const order = await request(app).post('/juna/orders').set(auth(otherClientUserId, 'USER')).send({
    clientRequestId: randomUUID(), junaPurchaseId: extensionPurchaseId, mealId: mealAId, deliveryMethod: 'PICKUP',
  });
  await request(app).put(`/juna/orders/${order.body.data.id}/accept`).set(auth(providerAUserId, 'PROVIDER'));
  const ticket = await request(app).post('/tickets').set(auth(otherClientUserId, 'USER')).send({
    orderId: order.body.data.id, category: 'DELIVERY', subject: 'Plat indisponible', description: 'Mon plat habituel a disparu du menu.',
  });
  expect(ticket.status).toBe(201);
  extensionTicketId = ticket.body.data.id;

  expect((await request(app).post(`/tickets/${extensionTicketId}/resolve`).set(auth(otherClientUserId, 'USER')).send({ action: 'EXTEND_VALIDITY', note: 'Interdit', extensionDays: 7 })).status).toBe(403);

  const before = await prisma.junaPurchase.findUniqueOrThrow({ where: { id: extensionPurchaseId } });
  for (const extensionDays of [undefined, 0, -1, 1.5, 366]) {
    const res = await request(app).post(`/tickets/${extensionTicketId}/resolve`).set(auth(adminUserId, 'ADMIN')).send({ action: 'EXTEND_VALIDITY', note: 'Test de borne', extensionDays });
    expect(res.status).toBe(400);
  }
  expect((await prisma.junaPurchase.findUniqueOrThrow({ where: { id: extensionPurchaseId } })).expiresAt).toEqual(before.expiresAt);

  const resolved = await request(app).post(`/tickets/${extensionTicketId}/resolve`).set(auth(adminUserId, 'ADMIN')).send({ action: 'EXTEND_VALIDITY', note: 'Plat indisponible : prolongation accordée.', extensionDays: 7 });
  expect(resolved.status).toBe(200);
  expect(resolved.body.data.resolution).toBe('EXTEND_VALIDITY');
  expect(resolved.body.data.resolvedBy).toBe(adminUserId);
  const after = await prisma.junaPurchase.findUniqueOrThrow({ where: { id: extensionPurchaseId } });
  expect(after.expiresAt.getTime() - before.expiresAt.getTime()).toBe(7 * 86400000);

  const replay = await request(app).post(`/tickets/${extensionTicketId}/resolve`).set(auth(adminUserId, 'ADMIN')).send({ action: 'EXTEND_VALIDITY', note: 'Rejeu', extensionDays: 7 });
  expect(replay.status).toBe(200);
  expect((await prisma.junaPurchase.findUniqueOrThrow({ where: { id: extensionPurchaseId } })).expiresAt).toEqual(after.expiresAt);
});
