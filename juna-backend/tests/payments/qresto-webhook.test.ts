import { randomUUID } from 'crypto';
import express from 'express';
import request from 'supertest';
import prisma from '@/config/database';
import paymentService from '@/services/payment.service';
import feexPayService from '@/services/feexpay.service';
import qrestoPaymentService from '@/modules/qresto/services/payment.service';
import qrestoOrderService from '@/modules/qresto/services/order.service';
import qrestoTableService from '@/modules/qresto/services/table.service';
import qrestoOrderRepository from '@/modules/qresto/repositories/order.repository';
import qrestoTableRepository from '@/modules/qresto/repositories/table.repository';
import qrestoPaymentRepository from '@/modules/qresto/repositories/payment.repository';
import { sendOrderConfirmedEmail, sendProviderNewOrderEmail, sendAdminPaymentReceivedEmail } from '@/services/email.service';
import { createNotification } from '@/services/notification.service';
import paymentRoutes from '@/routes/payment.routes';
import qrestoRoutes from '@/modules/qresto/routes';
import { errorHandler } from '@/middlewares/error.middleware';

jest.mock('@/services/feexpay.service', () => ({
  ...jest.requireActual('@/services/feexpay.service'),
  __esModule: true,
  default: {
    assertConfigured: jest.fn(),
    requestToPay: jest.fn(),
    getDepositStatus: jest.fn(),
    findReference: jest.fn(),
  },
}));
jest.mock('@/services/email.service', () => ({
  sendOrderConfirmedEmail: jest.fn(),
  sendProviderNewOrderEmail: jest.fn(),
  sendAdminPaymentReceivedEmail: jest.fn(),
}));
jest.mock('@/services/notification.service', () => ({ createNotification: jest.fn() }));

const app = express();
app.use(express.json());
app.use('/payments', paymentRoutes);
app.use('/qresto', qrestoRoutes);
app.use(errorHandler);
const webhook = (body: Record<string, unknown>) =>
  request(app)
    .post('/payments/webhook/feexpay')
    .set('Authorization', 'Bearer test_webhook_secret')
    .send(body);
const gateway = jest.mocked(feexPayService);

// --- Fixture Juna Eats (minimale, pour prouver l'étanchéité des deux systèmes) ---
const userId = randomUUID();
const providerUserId = randomUUID();
let providerId: string;
let subscriptionId: string;
let orderId: string;
let countryId: string;
let cityId: string;

// --- Fixture QResto ---
let restaurantId: string;
let restaurantSlug: string;
let dishId: string;
let sessionId: string;

async function makeQrestoBillableSession(subtotalFcfa = 7000) {
  const session = await prisma.qrestoTableSession.create({
    data: { restaurantId, tableNumber: 1, status: 'occupied' },
  });
  await prisma.qrestoTable.update({
    where: { restaurantId_tableNumber: { restaurantId, tableNumber: 1 } },
    data: { status: 'occupied', activeSessionId: session.id },
  });
  await prisma.qrestoOrder.create({
    data: {
      sessionId: session.id,
      restaurantId,
      tableNumber: 1,
      orderNumber: `CMD-${randomUUID().slice(0, 6)}`,
      items: [{ dishId, dishName: 'Riz au gras', unitPriceFcfa: subtotalFcfa, quantity: 1 }],
      status: 'ready',
    },
  });
  return session.id;
}

async function makeQrestoAttempt(opts: {
  requestedSubtotalFcfa: number;
  requestedTipFcfa?: number;
  reference?: string | null;
}) {
  const id = randomUUID();
  return prisma.qrestoPaymentAttempt.create({
    data: {
      id,
      restaurantId,
      sessionId,
      callbackInfo: `qresto:${id}`,
      requestedSubtotalFcfa: opts.requestedSubtotalFcfa,
      requestedTipFcfa: opts.requestedTipFcfa ?? 0,
      reference: opts.reference ?? null,
      status: 'PENDING',
    },
  });
}

beforeAll(async () => {
  await prisma.user.createMany({
    data: [userId, providerUserId].map((id) => ({
      id,
      email: `${id}@test.local`,
      name: 'QResto Webhook Test',
      password: 'unused',
      isVerified: true,
    })),
  });
  const country = await prisma.country.create({
    data: { code: randomUUID().slice(0, 8), translations: { fr: 'Test' } },
  });
  countryId = country.id;
  const city = await prisma.city.create({ data: { name: 'Webhook Test', countryId } });
  cityId = city.id;
  const provider = await prisma.provider.create({
    data: {
      userId: providerUserId,
      businessName: 'Test',
      businessAddress: 'Test',
      logo: 'https://example.invalid/a.jpg',
      cityId,
      status: 'APPROVED',
    },
  });
  providerId = provider.id;
  const sub = await prisma.subscription.create({
    data: {
      providerId,
      name: 'Test',
      description: 'Test',
      price: 3111,
      type: 'LUNCH',
      category: 'AFRICAN',
      duration: 'WEEK',
      imageUrl: 'https://example.invalid/a.jpg',
    },
  });
  subscriptionId = sub.id;

  const restaurant = await prisma.qrestoRestaurant.create({
    data: { slug: `chez-webhook-${randomUUID().slice(0, 6)}`, name: 'Chez Webhook Test' },
  });
  restaurantId = restaurant.id;
  restaurantSlug = restaurant.slug;
  const category = await prisma.qrestoCategory.create({
    data: { restaurantId, name: 'Plats', position: 1 },
  });
  const dish = await prisma.qrestoDish.create({
    data: {
      restaurantId,
      categoryId: category.id,
      name: 'Riz au gras',
      description: 'Test',
      priceFcfa: 7000,
      imageUrl: 'https://example.invalid/a.jpg',
    },
  });
  dishId = dish.id;
  await prisma.qrestoTable.create({ data: { restaurantId, tableNumber: 1 } });
});

beforeEach(async () => {
  jest.clearAllMocks();
  gateway.requestToPay.mockReset();
  gateway.getDepositStatus.mockReset();
  gateway.findReference.mockReset();
  jest.mocked(sendOrderConfirmedEmail).mockResolvedValue(undefined as any);
  jest.mocked(sendProviderNewOrderEmail).mockResolvedValue(undefined as any);
  jest.mocked(createNotification).mockResolvedValue(undefined as any);

  await prisma.order.deleteMany({ where: { userId } });
  const order = await prisma.order.create({
    data: {
      userId,
      subscriptionId,
      orderNumber: `TEST-${randomUUID()}`,
      amount: 3111,
      status: 'PENDING',
      deliveryMethod: 'PICKUP',
    },
  });
  orderId = order.id;

  await prisma.qrestoPaymentAttempt.deleteMany({ where: { restaurantId } });
  await prisma.qrestoPayment.deleteMany({ where: { restaurantId } });
  await prisma.qrestoOrder.deleteMany({ where: { restaurantId } });
  await prisma.qrestoTableSession.deleteMany({ where: { restaurantId } });
  await prisma.qrestoTable.updateMany({
    where: { restaurantId },
    data: { status: 'free', activeSessionId: null },
  });
  sessionId = await makeQrestoBillableSession();
});

afterAll(async () => {
  await prisma.order.deleteMany({ where: { userId } });
  await prisma.subscription.deleteMany({ where: { providerId } });
  await prisma.provider.delete({ where: { id: providerId } });
  await prisma.city.delete({ where: { id: cityId } });
  await prisma.country.delete({ where: { id: countryId } });
  await prisma.user.deleteMany({ where: { id: { in: [userId, providerUserId] } } });

  await prisma.qrestoPaymentAttempt.deleteMany({ where: { restaurantId } });
  await prisma.qrestoPayment.deleteMany({ where: { restaurantId } });
  await prisma.qrestoOrder.deleteMany({ where: { restaurantId } });
  await prisma.qrestoTableSession.deleteMany({ where: { restaurantId } });
  await prisma.qrestoTable.deleteMany({ where: { restaurantId } });
  await prisma.qrestoDish.deleteMany({ where: { restaurantId } });
  await prisma.qrestoCategory.deleteMany({ where: { restaurantId } });
  await prisma.qrestoRestaurant.delete({ where: { id: restaurantId } });
  await prisma.$disconnect();
});

test('le webhook partagé route une référence Juna Eats sans toucher à QResto', async () => {
  gateway.requestToPay.mockResolvedValue({ reference: randomUUID(), status: 'PENDING' } as any);
  const payment = await paymentService.initiateDeposit(userId, {
    orderId,
    phoneNumber: '+229 01 66 00 00 00',
    provider: 'MTN',
  });
  const attempt = await prisma.paymentAttempt.findFirstOrThrow({ where: { payment: { orderId } } });
  gateway.getDepositStatus.mockResolvedValue({ reference: attempt.reference!, status: 'SUCCESSFUL', amount: 3111 } as any);

  const res = await webhook({ reference: attempt.reference, status: 'SUCCESSFUL', amount: 3111 });
  expect(res.status).toBe(200);
  const updated = await prisma.payment.findUniqueOrThrow({ where: { id: payment.paymentId } });
  expect(updated.status).toBe('SUCCESS');
  expect(await prisma.qrestoPaymentAttempt.count({ where: { restaurantId } })).toBe(0);
});

test('le webhook partagé route une référence QResto sans toucher à Juna Eats', async () => {
  const reference = `qresto-ref-${randomUUID().slice(0, 8)}`;
  const attempt = await makeQrestoAttempt({ requestedSubtotalFcfa: 7000, requestedTipFcfa: 500 });
  await prisma.qrestoPaymentAttempt.update({ where: { id: attempt.id }, data: { reference } });
  gateway.getDepositStatus.mockResolvedValue({ reference, status: 'SUCCESSFUL', amount: 7500 } as any);

  const res = await webhook({ reference, status: 'SUCCESSFUL', amount: 7500, callback_info: attempt.callbackInfo });
  expect(res.status).toBe(200);

  const updatedAttempt = await prisma.qrestoPaymentAttempt.findUniqueOrThrow({ where: { id: attempt.id } });
  expect(updatedAttempt.status).toBe('SUCCESS');
  const payment = await prisma.qrestoPayment.findUniqueOrThrow({ where: { sessionId } });
  expect(payment.subtotalFcfa).toBe(7000);
  expect(payment.tipFcfa).toBe(500);
  expect(payment.totalFcfa).toBe(7500);
  const table = await prisma.qrestoTable.findUniqueOrThrow({ where: { restaurantId_tableNumber: { restaurantId, tableNumber: 1 } } });
  expect(table.status).toBe('paid');
});

test('une confirmation répétée (doublon webhook) est idempotente', async () => {
  const reference = `qresto-ref-${randomUUID().slice(0, 8)}`;
  const attempt = await makeQrestoAttempt({ requestedSubtotalFcfa: 7000, requestedTipFcfa: 0 });
  await prisma.qrestoPaymentAttempt.update({ where: { id: attempt.id }, data: { reference } });
  gateway.getDepositStatus.mockResolvedValue({ reference, status: 'SUCCESSFUL', amount: 7000 } as any);

  await webhook({ reference, status: 'SUCCESSFUL', amount: 7000, callback_info: attempt.callbackInfo });
  const secondRes = await webhook({ reference, status: 'SUCCESSFUL', amount: 7000, callback_info: attempt.callbackInfo });

  expect(secondRes.status).toBe(200);
  expect(await prisma.qrestoPayment.count({ where: { sessionId } })).toBe(1);
});

test('un montant incohérent est signalé pour vérification, jamais acté', async () => {
  const reference = `qresto-ref-${randomUUID().slice(0, 8)}`;
  const attempt = await makeQrestoAttempt({ requestedSubtotalFcfa: 7000, requestedTipFcfa: 0 });
  await prisma.qrestoPaymentAttempt.update({ where: { id: attempt.id }, data: { reference } });
  // FeexPay confirme un montant différent (1 FCFA) de celui réellement demandé (7000).
  gateway.getDepositStatus.mockResolvedValue({ reference, status: 'SUCCESSFUL', amount: 1 } as any);

  const res = await webhook({ reference, status: 'SUCCESSFUL', amount: 1, callback_info: attempt.callbackInfo });
  expect(res.status).toBe(200); // le webhook répond 200 (accusé réception), sans acter le paiement

  const updatedAttempt = await prisma.qrestoPaymentAttempt.findUniqueOrThrow({ where: { id: attempt.id } });
  expect(updatedAttempt.status).toBe('PENDING');
  expect(updatedAttempt.needsReview).toBe(true);
  expect(updatedAttempt.reviewReason).toBe('AMOUNT_MISMATCH');
  expect(await prisma.qrestoPayment.count({ where: { sessionId } })).toBe(0);
  const table = await prisma.qrestoTable.findUniqueOrThrow({ where: { restaurantId_tableNumber: { restaurantId, tableNumber: 1 } } });
  expect(table.status).not.toBe('paid');
});

test('un paiement Mobile Money en attente bloque l\'encaissement en caisse', async () => {
  await makeQrestoAttempt({ requestedSubtotalFcfa: 7000, requestedTipFcfa: 0 });
  await expect(
    qrestoPaymentService.markPaidAtCounter(restaurantSlug, 1, { method: 'cash', tipFcfa: 0 })
  ).rejects.toMatchObject({ code: 'PAYMENT_ATTEMPT_IN_PROGRESS' });
});

test('deux encaissements en caisse simultanés sur la même table : un seul aboutit', async () => {
  const results = await Promise.allSettled([
    qrestoPaymentService.markPaidAtCounter(restaurantSlug, 1, { method: 'cash', tipFcfa: 0 }),
    qrestoPaymentService.markPaidAtCounter(restaurantSlug, 1, { method: 'cash', tipFcfa: 0 }),
  ]);
  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');
  expect(fulfilled).toHaveLength(1);
  expect(rejected).toHaveLength(1);
  expect(await prisma.qrestoPayment.count({ where: { sessionId } })).toBe(1);
});

test('une confirmation FeexPay tardive après un échec réel ne réouvre jamais la tentative silencieusement', async () => {
  const reference = `qresto-ref-${randomUUID().slice(0, 8)}`;
  const attempt = await makeQrestoAttempt({ requestedSubtotalFcfa: 7000, requestedTipFcfa: 0 });
  await prisma.qrestoPaymentAttempt.update({ where: { id: attempt.id }, data: { reference } });

  // La tentative Mobile Money est réellement refusée : un webhook FAILED
  // l'acte, exactement comme dans le fonctionnement normal.
  gateway.getDepositStatus.mockResolvedValue({ reference, status: 'FAILED', amount: 7000 } as any);
  await webhook({ reference, status: 'FAILED', amount: 7000, callback_info: attempt.callbackInfo });
  expect((await prisma.qrestoPaymentAttempt.findUniqueOrThrow({ where: { id: attempt.id } })).status).toBe('FAILED');

  // La tentative étant FAILED, la caisse n'est plus bloquée : le client paie en espèces.
  await qrestoPaymentService.markPaidAtCounter(restaurantSlug, 1, { method: 'cash', tipFcfa: 0 });

  // FeexPay confirme finalement (en retard) que la même tentative a en fait réussi :
  // ne doit jamais recréer un paiement ni repasser la tentative en SUCCESS silencieusement.
  gateway.getDepositStatus.mockResolvedValue({ reference, status: 'SUCCESSFUL', amount: 7000 } as any);
  await webhook({ reference, status: 'SUCCESSFUL', amount: 7000, callback_info: attempt.callbackInfo });

  expect(await prisma.qrestoPayment.count({ where: { sessionId } })).toBe(1);
  const updatedAttempt = await prisma.qrestoPaymentAttempt.findUniqueOrThrow({ where: { id: attempt.id } });
  // Contradiction signalée pour rapprochement manuel (l'argent est peut-être
  // réellement arrivé deux fois), mais la tentative reste FAILED : jamais de
  // réouverture silencieuse.
  expect(updatedAttempt.status).toBe('FAILED');
  expect(updatedAttempt.needsReview).toBe(true);
  expect(updatedAttempt.reviewReason).toBe('LATE_SUCCESS_AFTER_FAILURE');
});

test('une écriture FAILED obsolète ne peut jamais écraser un succès déjà acté (markFailedIfPending)', async () => {
  const reference = `qresto-ref-${randomUUID().slice(0, 8)}`;
  const attempt = await makeQrestoAttempt({ requestedSubtotalFcfa: 7000, requestedTipFcfa: 0 });
  await prisma.qrestoPaymentAttempt.update({ where: { id: attempt.id }, data: { reference } });
  gateway.getDepositStatus.mockResolvedValue({ reference, status: 'SUCCESSFUL', amount: 7000 } as any);
  await webhook({ reference, status: 'SUCCESSFUL', amount: 7000, callback_info: attempt.callbackInfo });
  expect((await prisma.qrestoPaymentAttempt.findUniqueOrThrow({ where: { id: attempt.id } })).status).toBe('SUCCESS');

  // Une relecture tardive/obsolète (ex. réconciliation en retard sur un
  // ancien statut) tente d'écrire FAILED par-dessus : doit être un no-op.
  const paymentRepository = (await import('@/modules/qresto/repositories/payment.repository')).default;
  const wrote = await paymentRepository.markFailedIfPending(attempt.id, {});
  expect(wrote).toBe(false);

  const finalAttempt = await prisma.qrestoPaymentAttempt.findUniqueOrThrow({ where: { id: attempt.id } });
  expect(finalAttempt.status).toBe('SUCCESS');
  expect(await prisma.qrestoPayment.count({ where: { sessionId } })).toBe(1);
});

test('un paiement FeexPay confirmé après libération de la table est conservé mais ne touche plus la nouvelle session', async () => {
  const reference = `qresto-ref-${randomUUID().slice(0, 8)}`;
  const attempt = await makeQrestoAttempt({ requestedSubtotalFcfa: 7000, requestedTipFcfa: 0 });
  await prisma.qrestoPaymentAttempt.update({ where: { id: attempt.id }, data: { reference } });

  // La table a été libérée et réattribuée à une nouvelle session entre-temps
  // (cas réel : réconciliation/webhook très en retard, après le service suivant).
  const newSession = await prisma.qrestoTableSession.create({
    data: { restaurantId, tableNumber: 1, status: 'occupied' },
  });
  await prisma.qrestoTable.update({
    where: { restaurantId_tableNumber: { restaurantId, tableNumber: 1 } },
    data: { status: 'occupied', activeSessionId: newSession.id },
  });

  gateway.getDepositStatus.mockResolvedValue({ reference, status: 'SUCCESSFUL', amount: 7000 } as any);
  await webhook({ reference, status: 'SUCCESSFUL', amount: 7000, callback_info: attempt.callbackInfo });

  // Le paiement est conservé (l'argent est réellement arrivé) mais signalé,
  // sans jamais marquer payée la session suivante installée à cette table.
  const payment = await prisma.qrestoPayment.findUniqueOrThrow({ where: { sessionId } });
  expect(payment.totalFcfa).toBe(7000);
  const updatedAttempt = await prisma.qrestoPaymentAttempt.findUniqueOrThrow({ where: { id: attempt.id } });
  expect(updatedAttempt.status).toBe('SUCCESS');
  expect(updatedAttempt.needsReview).toBe(true);
  expect(updatedAttempt.reviewReason).toBe('LATE_SUCCESS_AFTER_RELEASE');
  const newSessionAfter = await prisma.qrestoTableSession.findUniqueOrThrow({ where: { id: newSession.id } });
  expect(newSessionAfter.status).toBe('occupied');
  const table = await prisma.qrestoTable.findUniqueOrThrow({ where: { restaurantId_tableNumber: { restaurantId, tableNumber: 1 } } });
  expect(table.status).toBe('occupied');
});

test('un échec ambigu à l\'initiation (timeout) ne marque jamais FAILED et continue de bloquer la caisse', async () => {
  // Instance représentative d'un échec AMBIGU (timeout/5xx), pas d'un rejet certain.
  const { FeexPayRequestError } = jest.requireActual('@/services/feexpay.service');
  gateway.requestToPay.mockRejectedValue(new FeexPayRequestError(false));
  gateway.getDepositStatus.mockResolvedValue({ reference: 'never-called', status: 'PENDING' } as any);

  await expect(
    qrestoPaymentService.payWithFeexPay(restaurantSlug, 1, {
      operator: 'mtn_momo',
      phoneNumber: '+2290166000000',
      tipFcfa: 0,
    })
  ).rejects.toBeInstanceOf(FeexPayRequestError);

  const attempt = await prisma.qrestoPaymentAttempt.findFirstOrThrow({ where: { sessionId } });
  expect(attempt.status).toBe('PENDING'); // jamais FAILED sur un résultat ambigu
  expect(attempt.reference).toBeNull();

  // Tant que ça reste PENDING, la caisse doit rester bloquée.
  await expect(
    qrestoPaymentService.markPaidAtCounter(restaurantSlug, 1, { method: 'cash', tipFcfa: 0 })
  ).rejects.toMatchObject({ code: 'PAYMENT_ATTEMPT_IN_PROGRESS' });
});

test('un webhook arrivant avant la sauvegarde locale de la référence rattache et finalise correctement', async () => {
  // La tentative existe déjà (créée avant l'appel FeexPay) mais reference est
  // encore null : exactement l'état juste après l'appel à requestToPay, avant
  // que notre propre code n'ait eu le temps d'écrire la référence reçue.
  const attempt = await makeQrestoAttempt({ requestedSubtotalFcfa: 7000, requestedTipFcfa: 0 });
  const reference = `qresto-ref-${randomUUID().slice(0, 8)}`;
  gateway.getDepositStatus.mockResolvedValue({
    reference,
    status: 'SUCCESSFUL',
    amount: 7000,
    callback_info: attempt.callbackInfo,
  } as any);

  const res = await webhook({ reference, status: 'SUCCESSFUL', amount: 7000, callback_info: attempt.callbackInfo });
  expect(res.status).toBe(200);

  const updatedAttempt = await prisma.qrestoPaymentAttempt.findUniqueOrThrow({ where: { id: attempt.id } });
  expect(updatedAttempt.status).toBe('SUCCESS');
  expect(updatedAttempt.reference).toBe(reference);
  expect(await prisma.qrestoPayment.count({ where: { sessionId } })).toBe(1);
});

test('un callback_info qui ne correspond pas à la réponse authentifiée FeexPay n\'est jamais accepté', async () => {
  const attempt = await makeQrestoAttempt({ requestedSubtotalFcfa: 7000, requestedTipFcfa: 0 });
  const reference = `qresto-ref-${randomUUID().slice(0, 8)}`;
  // FeexPay confirme un callback_info DIFFÉRENT de celui de la tentative trouvée localement.
  gateway.getDepositStatus.mockResolvedValue({
    reference,
    status: 'SUCCESSFUL',
    amount: 7000,
    callback_info: 'qresto:un-autre-id',
  } as any);

  await webhook({ reference, status: 'SUCCESSFUL', amount: 7000, callback_info: attempt.callbackInfo });

  const updatedAttempt = await prisma.qrestoPaymentAttempt.findUniqueOrThrow({ where: { id: attempt.id } });
  expect(updatedAttempt.status).toBe('PENDING');
  expect(await prisma.qrestoPayment.count({ where: { sessionId } })).toBe(0);
});

test('le reçu d\'une session n\'est jamais accessible sous le slug d\'un autre restaurant', async () => {
  await qrestoPaymentService.markPaidAtCounter(restaurantSlug, 1, { method: 'cash', tipFcfa: 0 });
  const otherRestaurant = await prisma.qrestoRestaurant.create({
    data: { slug: `chez-autre-${randomUUID().slice(0, 6)}`, name: 'Chez Autre' },
  });
  await expect(qrestoPaymentService.getReceiptForSession(otherRestaurant.slug, sessionId)).rejects.toMatchObject({
    code: 'PAYMENT_NOT_FOUND',
  });
  await expect(qrestoPaymentService.getReceiptForSession(restaurantSlug, sessionId)).resolves.toMatchObject({
    reference: expect.any(String),
  });
  await prisma.qrestoRestaurant.delete({ where: { id: otherRestaurant.id } });
});

test('une nouvelle commande est refusée tant qu\'un paiement est en attente sur la session', async () => {
  const qrestoOrderService = (await import('@/modules/qresto/services/order.service')).default;
  await makeQrestoAttempt({ requestedSubtotalFcfa: 7000, requestedTipFcfa: 0 });
  await expect(
    qrestoOrderService.createOrder(restaurantSlug, 1, { items: [{ dishId, quantity: 1 }] })
  ).rejects.toMatchObject({ code: 'PAYMENT_ATTEMPT_IN_PROGRESS' });
});

test('l\'annulation d\'une commande est refusée tant qu\'un paiement est en attente sur la session', async () => {
  const qrestoOrderService = (await import('@/modules/qresto/services/order.service')).default;
  const order = await prisma.qrestoOrder.findFirstOrThrow({ where: { sessionId } });
  await makeQrestoAttempt({ requestedSubtotalFcfa: 7000, requestedTipFcfa: 0 });

  await expect(qrestoOrderService.cancelOrder(restaurantSlug, order.id)).rejects.toMatchObject({
    code: 'PAYMENT_ATTEMPT_IN_PROGRESS',
  });
  expect((await prisma.qrestoOrder.findUniqueOrThrow({ where: { id: order.id } })).status).not.toBe('cancelled');
});

test('l\'annulation d\'une commande est refusée sur une table déjà payée', async () => {
  const qrestoOrderService = (await import('@/modules/qresto/services/order.service')).default;
  const order = await prisma.qrestoOrder.findFirstOrThrow({ where: { sessionId } });
  await qrestoPaymentService.markPaidAtCounter(restaurantSlug, 1, { method: 'cash', tipFcfa: 0 });

  await expect(qrestoOrderService.cancelOrder(restaurantSlug, order.id)).rejects.toMatchObject({
    code: 'SESSION_CLOSED',
  });
});

test('une action cuisine retardée ne réactive pas une tournée annulée après sa première lecture', async () => {
  const order = await prisma.qrestoOrder.findFirstOrThrow({ where: { sessionId } });
  await prisma.qrestoOrder.update({ where: { id: order.id }, data: { status: 'preparing' } });
  const read = qrestoOrderRepository.findById.bind(qrestoOrderRepository);
  const spy = jest.spyOn(qrestoOrderRepository, 'findById').mockImplementationOnce((restaurant, id) => (async () => {
    const snapshot = await read(restaurant, id);
    // L'annulation se termine pendant que l'action cuisine conserve sa lecture initiale.
    await qrestoOrderService.cancelOrder(restaurantSlug, id, 'Erreur');
    return snapshot;
  })() as unknown as ReturnType<typeof qrestoOrderRepository.findById>);
  try {
    await expect(qrestoOrderService.updateOrderStatus(restaurantSlug, order.id, 'ready', 'kitchen'))
      .rejects.toMatchObject({ code: 'INVALID_ORDER_TRANSITION' });
    expect((await prisma.qrestoOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('cancelled');
  } finally {
    spy.mockRestore();
  }
});

test('deux transitions simultanées vers servie ne peuvent pas être toutes les deux acceptées', async () => {
  const order = await prisma.qrestoOrder.findFirstOrThrow({ where: { sessionId } });
  const results = await Promise.allSettled([
    qrestoOrderService.updateOrderStatus(restaurantSlug, order.id, 'completed', 'staff'),
    qrestoOrderService.updateOrderStatus(restaurantSlug, order.id, 'completed', 'staff'),
  ]);
  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.filter(r => r.status === 'rejected')).toHaveLength(1);
  expect((await prisma.qrestoOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('completed');
});

test('un échec enregistré pendant la relecture FeexPay du succès est signalé sans réouverture', async () => {
  const reference = `qresto-ref-${randomUUID()}`;
  const attempt = await makeQrestoAttempt({ requestedSubtotalFcfa: 7000, reference });
  gateway.getDepositStatus.mockImplementationOnce(async () => {
    await qrestoPaymentRepository.markFailedIfPending(attempt.id, {});
    return { reference, status: 'SUCCESSFUL', amount: 7000 } as any;
  });
  const res = await webhook({ reference, status: 'SUCCESSFUL', amount: 7000, callback_info: attempt.callbackInfo });
  expect(res.status).toBe(200);
  expect(await prisma.qrestoPaymentAttempt.findUniqueOrThrow({ where: { id: attempt.id } }))
    .toMatchObject({ status: 'FAILED', needsReview: true, reviewReason: 'LATE_SUCCESS_AFTER_FAILURE' });
  expect(await prisma.qrestoPayment.count({ where: { sessionId } })).toBe(0);
});

test('un échec enregistré après la première lecture de finalisation est aussi signalé sous verrou', async () => {
  const reference = `qresto-ref-${randomUUID()}`;
  const attempt = await makeQrestoAttempt({ requestedSubtotalFcfa: 7000, reference });
  gateway.getDepositStatus.mockResolvedValue({ reference, status: 'SUCCESSFUL', amount: 7000 } as any);
  const lock = qrestoTableRepository.lockTable.bind(qrestoTableRepository);
  const spy = jest.spyOn(qrestoTableRepository, 'lockTable').mockImplementationOnce(async (tx, id) => {
    await lock(tx, id);
    await qrestoPaymentRepository.markFailedIfPending(attempt.id, {});
  });
  try {
    const res = await webhook({ reference, status: 'SUCCESSFUL', amount: 7000, callback_info: attempt.callbackInfo });
    expect(res.status).toBe(200);
    expect(await prisma.qrestoPaymentAttempt.findUniqueOrThrow({ where: { id: attempt.id } }))
      .toMatchObject({ status: 'FAILED', needsReview: true, reviewReason: 'LATE_SUCCESS_AFTER_FAILURE' });
    expect(await prisma.qrestoPayment.count({ where: { sessionId } })).toBe(0);
  } finally {
    spy.mockRestore();
  }
});

test('une réattribution après la lecture de table est détectée sous verrou avant de marquer payée', async () => {
  const reference = `qresto-ref-${randomUUID()}`;
  const attempt = await makeQrestoAttempt({ requestedSubtotalFcfa: 7000, reference });
  const nextSession = await prisma.qrestoTableSession.create({ data: { restaurantId, tableNumber: 1, status: 'occupied' } });
  gateway.getDepositStatus.mockResolvedValue({ reference, status: 'SUCCESSFUL', amount: 7000 } as any);
  const read = qrestoTableRepository.findByNumber.bind(qrestoTableRepository);
  const spy = jest.spyOn(qrestoTableRepository, 'findByNumber').mockImplementationOnce((restaurant, number) => (async () => {
    const snapshot = await read(restaurant, number);
    await prisma.qrestoTable.update({
      where: { restaurantId_tableNumber: { restaurantId, tableNumber: 1 } },
      data: { activeSessionId: nextSession.id, status: 'occupied' },
    });
    return snapshot;
  })() as unknown as ReturnType<typeof qrestoTableRepository.findByNumber>);
  try {
    const res = await webhook({ reference, status: 'SUCCESSFUL', amount: 7000, callback_info: attempt.callbackInfo });
    expect(res.status).toBe(200);
    expect(await prisma.qrestoPaymentAttempt.findUniqueOrThrow({ where: { id: attempt.id } }))
      .toMatchObject({ status: 'SUCCESS', needsReview: true, reviewReason: 'LATE_SUCCESS_AFTER_RELEASE' });
    expect(await prisma.qrestoTable.findUniqueOrThrow({ where: { restaurantId_tableNumber: { restaurantId, tableNumber: 1 } } }))
      .toMatchObject({ activeSessionId: nextSession.id, status: 'occupied' });
    expect((await prisma.qrestoTableSession.findUniqueOrThrow({ where: { id: nextSession.id } })).status).toBe('occupied');
    expect(await prisma.qrestoPayment.count({ where: { sessionId } })).toBe(1);
  } finally {
    spy.mockRestore();
  }
});

test('une commande renvoyée avec le même jeton client n\'est jamais créée deux fois', async () => {
  const clientRequestId = randomUUID();
  const input = { items: [{ dishId, quantity: 2 }], clientRequestId };

  const first = await qrestoOrderService.createOrder(restaurantSlug, 1, input);
  const second = await qrestoOrderService.createOrder(restaurantSlug, 1, input);

  expect(second.id).toBe(first.id);
  expect(await prisma.qrestoOrder.count({ where: { sessionId, clientRequestId } })).toBe(1);
});

test('deux reprises concurrentes avec le même jeton client n\'aboutissent jamais à deux commandes', async () => {
  const clientRequestId = randomUUID();
  const input = { items: [{ dishId, quantity: 1 }], clientRequestId };

  const [a, b] = await Promise.all([
    qrestoOrderService.createOrder(restaurantSlug, 1, input),
    qrestoOrderService.createOrder(restaurantSlug, 1, input),
  ]);

  expect(a.id).toBe(b.id);
  expect(await prisma.qrestoOrder.count({ where: { sessionId, clientRequestId } })).toBe(1);
});

test('la session d\'une table n\'est plus l\'ancienne session payée après libération', async () => {
  await qrestoPaymentService.markPaidAtCounter(restaurantSlug, 1, { method: 'cash', tipFcfa: 0 });
  await qrestoTableService.releaseTable(restaurantSlug, 1);

  const active = await qrestoTableService.getActiveSession(restaurantSlug, 1);
  expect(active).toBeNull();
});

test('une renumérotation concurrente à une commande ne produit jamais une session désynchronisée de la table', async () => {
  const table = await prisma.qrestoTable.upsert({
    where: { restaurantId_tableNumber: { restaurantId, tableNumber: 90 } },
    update: { status: 'free', activeSessionId: null },
    create: { restaurantId, tableNumber: 90 },
  });

  const [renameResult, orderResult] = await Promise.allSettled([
    qrestoTableService.updateTableNumber(restaurantSlug, table.id, { tableNumber: 91 }),
    qrestoOrderService.createOrder(restaurantSlug, 90, { items: [{ dishId, quantity: 1 }] }),
  ]);

  // Jamais les deux à la fois : soit la commande occupe la table avant la
  // renumérotation (qui doit alors échouer), soit l'inverse (la commande ne
  // trouve alors plus de table numéro 90).
  expect(renameResult.status === 'fulfilled' && orderResult.status === 'fulfilled').toBe(false);

  if (orderResult.status === 'fulfilled') {
    expect(renameResult.status).toBe('rejected');
    if (renameResult.status === 'rejected') {
      expect((renameResult.reason as { code?: string }).code).toBe('TABLE_HAS_ACTIVE_SESSION');
    }
    const refreshedTable = await prisma.qrestoTable.findUniqueOrThrow({ where: { id: table.id } });
    expect(refreshedTable.tableNumber).toBe(90);
    const session = await prisma.qrestoTableSession.findUniqueOrThrow({
      where: { id: orderResult.value.sessionId },
    });
    expect(session.tableNumber).toBe(refreshedTable.tableNumber);
  } else {
    expect(renameResult.status).toBe('fulfilled');
    expect(orderResult.status).toBe('rejected');
  }
});

test('le suivi HTTP retourne NONE quand aucun paiement n’a été lancé', async () => {
  const res = await request(app).get(`/qresto/restaurants/${restaurantSlug}/sessions/${sessionId}/payment-status`);
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ sessionId, status: 'NONE' });
  expect(gateway.requestToPay).not.toHaveBeenCalled();
});

test('le suivi relit FeexPay et permet la caisse uniquement après échec confirmé', async () => {
  const reference = `status-${randomUUID()}`;
  await makeQrestoAttempt({ requestedSubtotalFcfa: 7000, reference });
  gateway.getDepositStatus.mockResolvedValue({ reference, status: 'PENDING', amount: 7000 } as any);
  const pending = await request(app).get(`/qresto/restaurants/${restaurantSlug}/sessions/${sessionId}/payment-status`);
  expect(pending.body.status).toBe('PENDING');
  await expect(qrestoPaymentService.markPaidAtCounter(restaurantSlug, 1, { method: 'cash', tipFcfa: 0 }))
    .rejects.toMatchObject({ code: 'PAYMENT_ATTEMPT_IN_PROGRESS' });
  gateway.getDepositStatus.mockResolvedValue({ reference, status: 'FAILED', amount: 7000 } as any);
  const failed = await request(app).get(`/qresto/restaurants/${restaurantSlug}/sessions/${sessionId}/payment-status`);
  expect(failed.body.status).toBe('FAILED');
  await qrestoPaymentService.markPaidAtCounter(restaurantSlug, 1, { method: 'cash', tipFcfa: 0 });
  expect(gateway.requestToPay).not.toHaveBeenCalled();
});

test('le suivi récupère le reçu historique après libération, sans numéro de téléphone', async () => {
  await qrestoPaymentService.markPaidAtCounter(restaurantSlug, 1, { method: 'cash', tipFcfa: 0 });
  const tableService = (await import('@/modules/qresto/services/table.service')).default;
  await tableService.releaseTable(restaurantSlug, 1);
  await prisma.qrestoPayment.update({ where: { sessionId }, data: { phoneNumber: '+2290166000000' } });
  const res = await request(app).get(`/qresto/restaurants/${restaurantSlug}/sessions/${sessionId}/payment-status`);
  expect(res.status).toBe(200);
  expect(res.body.status).toBe('SUCCESS');
  expect(res.body.receipt.totalFcfa).toBe(7000);
  expect(res.body.payment.sessionId).toBe(sessionId);
  expect(res.body.payment).not.toHaveProperty('phoneNumber');
  expect(gateway.requestToPay).not.toHaveBeenCalled();
});

test('le suivi ne divulgue pas la session d’un autre restaurant', async () => {
  const other = await prisma.qrestoRestaurant.create({ data: { slug: `other-status-${randomUUID()}`, name: 'Autre' } });
  try {
    const res = await request(app).get(`/qresto/restaurants/${other.slug}/sessions/${sessionId}/payment-status`);
    expect(res.status).toBe(404);
    expect(gateway.getDepositStatus).not.toHaveBeenCalled();
  } finally {
    await prisma.qrestoRestaurant.delete({ where: { id: other.id } });
  }
});

test('un paiement nécessitant revue reste bloquant même si sa tentative est FAILED', async () => {
  const attempt = await makeQrestoAttempt({ requestedSubtotalFcfa: 7000 });
  await prisma.qrestoPaymentAttempt.update({ where: { id: attempt.id }, data: { status: 'FAILED', needsReview: true } });
  const res = await request(app).get(`/qresto/restaurants/${restaurantSlug}/sessions/${sessionId}/payment-status`);
  expect(res.body.status).toBe('REVIEW');
  await expect(qrestoPaymentService.markPaidAtCounter(restaurantSlug, 1, { method: 'cash', tipFcfa: 0 }))
    .rejects.toMatchObject({ code: 'PAYMENT_ATTEMPT_IN_PROGRESS' });
  expect(gateway.requestToPay).not.toHaveBeenCalled();
});

test('une page ancienne ne peut lancer un paiement pour la nouvelle session de la table', async () => {
  const res = await request(app).post(`/qresto/restaurants/${restaurantSlug}/tables/1/payments/feexpay`)
    .send({ sessionId: randomUUID(), operator: 'mtn_momo', phoneNumber: '+2290166000000', tipFcfa: 0 });
  expect(res.status).toBe(409);
  expect(res.body.code).toBe('SESSION_CHANGED');
  expect(gateway.requestToPay).not.toHaveBeenCalled();
  expect(await prisma.qrestoPaymentAttempt.count({ where: { sessionId } })).toBe(0);
});
