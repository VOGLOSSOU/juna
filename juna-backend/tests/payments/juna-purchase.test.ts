import { cleanupJunaFixtureEmails } from './helpers/juna-email-cleanup';
import { randomUUID } from 'crypto';
import express from 'express';
import request from 'supertest';
import prisma from '@/config/database';
import junaOfferService from '@/services/juna-offer.service';
import junaPurchaseService from '@/services/juna-purchase.service';
import feexPayService from '@/services/feexpay.service';
import paymentRoutes from '@/routes/payment.routes';
import junaRoutes from '@/routes/juna.routes';
import { errorHandler } from '@/middlewares/error.middleware';
import { generateAccessToken } from '@/utils/jwt.util';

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

const app = express();
app.use(express.json());
app.use('/payments', paymentRoutes);
app.use('/juna', junaRoutes);
app.use(errorHandler);
const gateway = jest.mocked(feexPayService);

const userId = randomUUID();
const otherUserId = randomUUID();
const providerUserId = randomUUID();
let providerId: string, countryId: string, cityId: string, mealId: string, offerId: string;

const auth = (id = userId) => ({
  Authorization: `Bearer ${generateAccessToken({ userId: id, email: `${id}@test.local`, role: 'USER' })}`,
});
const webhook = () =>
  request(app).post('/payments/webhook/feexpay').set('Authorization', 'Bearer test_webhook_secret');
const purchaseBody = (clientRequestId = randomUUID()) => ({
  clientRequestId,
  phoneNumber: '+229 01 66 00 00 00',
  provider: 'MTN',
});

beforeAll(async () => {
  await prisma.user.createMany({
    data: [userId, otherUserId, providerUserId].map((id) => ({
      id,
      email: `${id}@test.local`,
      name: 'Juna Purchase Test',
      password: 'unused',
      isVerified: true,
    })),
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
  const offer = await junaOfferService.create({
    name: `Juna Purchase Test ${randomUUID().slice(0, 8)}`,
    price: 6000,
    mealsIncluded: 6,
    mealType: 'LUNCH',
    validityDays: 21,
    bonusMeals: 2,
    isActive: false,
  });
  await junaOfferService.addItem(offer.id, mealId);
  await junaOfferService.update(offer.id, { isActive: true });
  offerId = offer.id;
});

afterAll(async () => {
  await cleanupJunaFixtureEmails([userId, otherUserId], [providerId]);
  await prisma.junaCreditMovement.deleteMany({ where: { purchase: { userId: { in: [userId, otherUserId] } } } });
  await prisma.junaPurchase.deleteMany({ where: { userId: { in: [userId, otherUserId] } } });
  await prisma.paymentAttempt.deleteMany({ where: { payment: { junaCheckout: { userId: { in: [userId, otherUserId] } } } } });
  await prisma.payment.deleteMany({ where: { junaCheckout: { userId: { in: [userId, otherUserId] } } } });
  await prisma.junaCheckout.deleteMany({ where: { userId: { in: [userId, otherUserId] } } });
  await prisma.junaOfferItem.deleteMany({ where: { mealId } });
  await prisma.junaOffer.deleteMany({ where: { id: offerId } });
  await prisma.meal.deleteMany({ where: { providerId } });
  await prisma.provider.delete({ where: { id: providerId } });
  await prisma.city.delete({ where: { id: cityId } });
  await prisma.country.delete({ where: { id: countryId } });
  await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId, providerUserId] } } });
  await prisma.$disconnect();
});

beforeEach(() => {
  jest.clearAllMocks();
  gateway.requestToPay.mockReset();
  gateway.getDepositStatus.mockReset();
  gateway.findReference.mockReset();
});

test('un achat confirmé immédiatement émet le pass avec le solde et l\'expiration attendus', async () => {
  const reference = randomUUID();
  gateway.requestToPay.mockResolvedValueOnce({ reference, status: 'SUCCESSFUL', amount: 6000 } as any);
  gateway.getDepositStatus.mockResolvedValueOnce({ reference, status: 'SUCCESSFUL', amount: 6000 } as any);

  const before = Date.now();
  const res = await request(app)
    .post(`/juna/offers/${offerId}/purchase`)
    .set(auth())
    .send(purchaseBody());
  expect(res.status).toBe(200);
  expect(res.body.data.status).toBe('SUCCESS');
  expect(res.body.data.purchaseId).toBeTruthy();

  const purchase = await prisma.junaPurchase.findUniqueOrThrow({ where: { id: res.body.data.purchaseId } });
  expect(purchase.mealsTotal).toBe(8); // 6 inclus + 2 bonus, figés à l'achat
  expect(purchase.mealsRemaining).toBe(8);
  expect(purchase.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 21 * 86400000);

  const movement = await prisma.junaCreditMovement.findFirstOrThrow({ where: { purchaseId: purchase.id, type: 'GRANTED' } });
  expect(movement.quantity).toBe(8);

  const checkout = await prisma.junaCheckout.findUniqueOrThrow({ where: { id: res.body.data.checkoutId } });
  expect(checkout.status).toBe('SUCCESS');
  expect(await prisma.junaEmailDelivery.count({ where: { eventKey: { startsWith: `JUNA_PURCHASE:${checkout.id}:` } } })).toBe(2);
  expect(await prisma.notification.count({ where: { eventKey: `JUNA_PURCHASE:${checkout.id}:${purchase.userId}` } })).toBe(1);
});

test('rejouer le même jeton client après succès ne rappelle jamais FeexPay et renvoie le même pass', async () => {
  const clientRequestId = randomUUID();
  const reference = randomUUID();
  gateway.requestToPay.mockResolvedValueOnce({ reference, status: 'SUCCESSFUL', amount: 6000 } as any);
  gateway.getDepositStatus.mockResolvedValueOnce({ reference, status: 'SUCCESSFUL', amount: 6000 } as any);
  const first = await request(app).post(`/juna/offers/${offerId}/purchase`).set(auth(otherUserId)).send(purchaseBody(clientRequestId));
  expect(first.body.data.status).toBe('SUCCESS');

  gateway.requestToPay.mockClear();
  gateway.getDepositStatus.mockClear();
  gateway.requestToPay.mockRejectedValue(new Error('ne doit jamais être rappelé'));
  gateway.getDepositStatus.mockRejectedValue(new Error('ne doit jamais être rappelé'));
  const replay = await request(app).post(`/juna/offers/${offerId}/purchase`).set(auth(otherUserId)).send(purchaseBody(clientRequestId));
  expect(replay.status).toBe(200);
  expect(replay.body.data.purchaseId).toBe(first.body.data.purchaseId);
  expect(replay.body.data.checkoutId).toBe(first.body.data.checkoutId);
  expect(gateway.requestToPay).not.toHaveBeenCalled();
});

test('le webhook partagé route une référence d\'achat de pass Juna sans la confondre avec un abonnement ou QResto', async () => {
  const reference = randomUUID();
  gateway.requestToPay.mockResolvedValueOnce({ reference, status: 'PENDING' } as any);
  const initiated = await request(app).post(`/juna/offers/${offerId}/purchase`).set(auth()).send(purchaseBody());
  expect(initiated.body.data.status).toBe('PROCESSING');

  gateway.getDepositStatus.mockResolvedValueOnce({ reference, status: 'SUCCESSFUL', amount: 6000 } as any);
  const res = await webhook().send({ reference, amount: 6000, status: 'SUCCESSFUL' });
  expect(res.status).toBe(200);

  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: initiated.body.data.paymentId } });
  expect(payment.status).toBe('SUCCESS');
  const purchase = await prisma.junaPurchase.findUniqueOrThrow({ where: { checkoutId: initiated.body.data.checkoutId } });
  expect(purchase.mealsRemaining).toBe(8);
});

test('rejouer le même jeton client pendant qu\'un paiement est en cours ne relance jamais FeexPay', async () => {
  const clientRequestId = randomUUID();
  const reference = randomUUID();
  gateway.requestToPay.mockResolvedValueOnce({ reference, status: 'PENDING' } as any);
  const first = await request(app).post(`/juna/offers/${offerId}/purchase`).set(auth(otherUserId)).send(purchaseBody(clientRequestId));
  expect(first.body.data.status).toBe('PROCESSING');

  gateway.requestToPay.mockClear();
  const second = await request(app).post(`/juna/offers/${offerId}/purchase`).set(auth(otherUserId)).send(purchaseBody(clientRequestId));
  expect(second.status).toBe(200);
  expect(second.body.data.checkoutId).toBe(first.body.data.checkoutId);
  expect(second.body.data.paymentId).toBe(first.body.data.paymentId);
  expect(second.body.data.status).toBe('PROCESSING');
  expect(gateway.requestToPay).not.toHaveBeenCalled();

  gateway.getDepositStatus.mockResolvedValueOnce({ reference, status: 'SUCCESSFUL', amount: 6000 } as any);
  const resolved = await webhook().send({ reference, amount: 6000, status: 'SUCCESSFUL' });
  expect(resolved.status).toBe(200);
  expect((await prisma.junaPurchase.findUniqueOrThrow({ where: { checkoutId: first.body.data.checkoutId } })).mealsRemaining).toBe(8);
});

test('un montant ou une référence incohérente au niveau du webhook ne confirme jamais le pass', async () => {
  const reference = randomUUID();
  gateway.requestToPay.mockResolvedValueOnce({ reference, status: 'PENDING' } as any);
  const initiated = await request(app).post(`/juna/offers/${offerId}/purchase`).set(auth()).send(purchaseBody());

  gateway.getDepositStatus.mockResolvedValueOnce({ reference, status: 'SUCCESSFUL', amount: 1 } as any);
  await webhook().send({ reference, amount: 1, status: 'SUCCESSFUL' });

  const attempt = await prisma.paymentAttempt.findFirstOrThrow({ where: { payment: { junaCheckoutId: initiated.body.data.checkoutId } } });
  expect(attempt.needsReview).toBe(true);
  expect(await prisma.junaPurchase.findUnique({ where: { checkoutId: initiated.body.data.checkoutId } })).toBeNull();
});

test('ne publie jamais un pass depuis une offre inactive ou inexistante', async () => {
  const draft = await junaOfferService.create({
    name: `Juna Purchase Draft ${randomUUID().slice(0, 8)}`,
    price: 4000,
    mealsIncluded: 4,
    mealType: 'LUNCH',
    validityDays: 10,
    bonusMeals: 0,
    isActive: false,
  });
  const res = await request(app).get(`/juna/offers/${draft.id}`);
  expect(res.status).toBe(404);
  const missing = await request(app).get(`/juna/offers/${randomUUID()}`);
  expect(missing.status).toBe(404);
});

test('le catalogue des offres publiées est consultable sans authentification', async () => {
  const list = await request(app).get('/juna/offers');
  expect(list.status).toBe(200);
  expect(list.body.data.some((o: { id: string }) => o.id === offerId)).toBe(true);
  const detail = await request(app).get(`/juna/offers/${offerId}`);
  expect(detail.status).toBe(200);
  expect(detail.body.data.id).toBe(offerId);
});

test('un corps d\'achat invalide est rejeté en 400, jamais en erreur serveur', async () => {
  const missingFields = await request(app).post(`/juna/offers/${offerId}/purchase`).set(auth()).send({});
  expect(missingFields.status).toBe(400);
  const badClientRequestId = await request(app)
    .post(`/juna/offers/${offerId}/purchase`)
    .set(auth())
    .send({ clientRequestId: 'not-a-uuid', phoneNumber: '+229 01 66 00 00 00', provider: 'MTN' });
  expect(badClientRequestId.status).toBe(400);
  expect(gateway.requestToPay).not.toHaveBeenCalled();
});

test('un succès tardif qui contredit un échec déjà acté est signalé pour contrôle, jamais réémis', async () => {
  const reference = randomUUID();
  gateway.requestToPay.mockResolvedValueOnce({ reference, status: 'FAILED' } as any);
  const initiated = await request(app).post(`/juna/offers/${offerId}/purchase`).set(auth(otherUserId)).send(purchaseBody());
  expect(initiated.body.data.status).toBe('FAILED');

  gateway.getDepositStatus.mockResolvedValueOnce({ reference, status: 'SUCCESSFUL', amount: 6000 } as any);
  const res = await webhook().send({ reference, amount: 6000, status: 'SUCCESSFUL' });
  expect(res.status).toBe(200);

  const attempt = await prisma.paymentAttempt.findFirstOrThrow({ where: { payment: { junaCheckoutId: initiated.body.data.checkoutId } } });
  expect(attempt.status).toBe('FAILED');
  expect(attempt.needsReview).toBe(true);
  expect(attempt.reviewReason).toBe('LATE_SUCCESS_AFTER_FAILURE');
  expect(await prisma.junaPurchase.findUnique({ where: { checkoutId: initiated.body.data.checkoutId } })).toBeNull();
});

test('mes pass affichent le nom et le type figés à l\'achat, jamais ceux de l\'offre modifiée depuis', async () => {
  const reference = randomUUID();
  gateway.requestToPay.mockResolvedValueOnce({ reference, status: 'SUCCESSFUL', amount: 6000 } as any);
  gateway.getDepositStatus.mockResolvedValueOnce({ reference, status: 'SUCCESSFUL', amount: 6000 } as any);
  const bought = await request(app).post(`/juna/offers/${offerId}/purchase`).set(auth(otherUserId)).send(purchaseBody());
  expect(bought.body.data.status).toBe('SUCCESS');

  await junaOfferService.update(offerId, { isActive: false });
  await junaOfferService.update(offerId, { mealType: 'DINNER' });

  const mine = await request(app).get('/juna/purchases/me').set(auth(otherUserId));
  expect(mine.status).toBe(200);
  const purchase = mine.body.data.find((p: { id: string }) => p.id === bought.body.data.purchaseId);
  expect(purchase.checkout.mealTypeSnapshot).toBe('LUNCH');
  expect(purchase.offer).toBeUndefined();

  await junaOfferService.update(offerId, { mealType: 'LUNCH' });
  await junaOfferService.update(offerId, { isActive: true });
});

test('listForAdmin filtre par client et par recherche nom/email', async () => {
  const reference = randomUUID();
  gateway.requestToPay.mockResolvedValueOnce({ reference, status: 'SUCCESSFUL', amount: 6000 } as any);
  gateway.getDepositStatus.mockResolvedValueOnce({ reference, status: 'SUCCESSFUL', amount: 6000 } as any);
  const bought = await request(app).post(`/juna/offers/${offerId}/purchase`).set(auth(userId)).send(purchaseBody());
  expect(bought.body.data.status).toBe('SUCCESS');

  const byUser = await junaPurchaseService.listForAdmin({ userId });
  expect(byUser.items.some((p) => p.id === bought.body.data.purchaseId)).toBe(true);
  expect(byUser.items.every((p) => p.userId === userId)).toBe(true);

  const bySearch = await junaPurchaseService.listForAdmin({ search: `${userId}@test.local` });
  expect(bySearch.items.some((p) => p.id === bought.body.data.purchaseId)).toBe(true);

  const otherOnly = await junaPurchaseService.listForAdmin({ userId: otherUserId });
  expect(otherOnly.items.some((p) => p.id === bought.body.data.purchaseId)).toBe(false);
});
