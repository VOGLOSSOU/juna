import { randomUUID } from 'crypto';
import express from 'express';
import request from 'supertest';
import prisma from '@/config/database';
import feexPayService, { FeexPayRequestError } from '@/services/feexpay.service';
import bonPlanOrderService from '@/services/bon-plan-order.service';
import bonPlanRefundService from '@/services/bon-plan-refund.service';
import bonPlanPayoutService from '@/services/bon-plan-payout.service';
import bonPlanTicketService from '@/services/bon-plan-ticket.service';
import paymentRoutes from '@/routes/payment.routes';
import bonPlanRoutes from '@/routes/bon-plan.routes';
import mealRoutes from '@/routes/meal.routes';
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
    initiatePayout: jest.fn(),
    getPayoutStatus: jest.fn(),
    findPayoutReference: jest.fn(),
  },
}));

const app = express();
app.use(express.json());
app.use('/payments', paymentRoutes);
app.use('/bons-plans', bonPlanRoutes);
app.use('/meals', mealRoutes);
app.use(errorHandler);
const gateway = jest.mocked(feexPayService);

const userId = randomUUID();
const providerUserId = randomUUID();
const otherProviderUserId = randomUUID();
const adminId = randomUUID();
let providerId: string,
  otherProviderId: string,
  countryId: string,
  cityId: string,
  mainMealId: string,
  addonMealId: string,
  variantMealId: string,
  rangeMealId: string,
  unclassifiedMealId: string,
  otherProviderMealId: string,
  rangePricingLow: number,
  rangePricingHigh: number;

const auth = (id = userId) => ({
  Authorization: `Bearer ${generateAccessToken({ userId: id, email: `${id}@test.local`, role: 'USER' })}`,
});
const webhook = () =>
  request(app).post('/payments/webhook/feexpay').set('Authorization', 'Bearer test_webhook_secret');
const checkoutBody = (overrides: Record<string, unknown> = {}) => ({
  providerId,
  lines: [{ role: 'MAIN', mealId: mainMealId, quantity: 1 }],
  deliveryMethod: 'PICKUP',
  clientRequestId: randomUUID(),
  phoneNumber: '+229 01 66 00 00 00',
  provider: 'MTN',
  expectedTotalAmount: 3000,
  ...overrides,
});

beforeAll(async () => {
  await prisma.user.createMany({
    data: [userId, providerUserId, otherProviderUserId, adminId].map((id) => ({
      id,
      email: `${id}@test.local`,
      name: 'Bon Plan Test',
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
        businessName: 'Resto Bon Plan Test',
        businessAddress: 'Test',
        cityId,
        logo: 'https://example.invalid/test.jpg',
        status: 'APPROVED',
        acceptsDelivery: true,
        acceptsPickup: true,
      },
    })
  ).id;
  otherProviderId = (
    await prisma.provider.create({
      data: {
        userId: otherProviderUserId,
        businessName: 'Autre Resto Test',
        businessAddress: 'Test',
        cityId,
        logo: 'https://example.invalid/test.jpg',
        status: 'APPROVED',
        acceptsPickup: true,
      },
    })
  ).id;

  mainMealId = (
    await prisma.meal.create({
      data: {
        providerId,
        name: 'Riz au gras',
        description: 'Riz, viande, légumes',
        price: 3000,
        mealType: 'LUNCH',
        category: 'MAIN_COURSE',
        imageUrl: 'https://example.invalid/riz.jpg',
      },
    })
  ).id;
  addonMealId = (
    await prisma.meal.create({
      data: {
        providerId,
        name: 'Jus de bissap',
        description: 'Boisson locale',
        price: 500,
        mealType: 'ANYTIME',
        category: 'DRINK',
        imageUrl: 'https://example.invalid/bissap.jpg',
      },
    })
  ).id;
  const variantMeal = await prisma.meal.create({
    data: {
      providerId,
      name: 'Poulet braisé',
      description: 'Portions variées',
      price: 2000,
      priceType: 'MULTIPLE',
      mealType: 'LUNCH',
      category: 'MAIN_COURSE',
      imageUrl: 'https://example.invalid/poulet.jpg',
    },
  });
  variantMealId = variantMeal.id;
  await prisma.mealPricing.createMany({
    data: [
      { mealId: variantMealId, label: 'Demi', price: 2000 },
      { mealId: variantMealId, label: 'Entier', price: 3500 },
    ],
  });
  rangePricingLow = 200;
  rangePricingHigh = 1000;
  rangeMealId = (
    await prisma.meal.create({
      data: {
        providerId,
        name: 'Participation libre',
        description: 'Montant libre encadré',
        price: rangePricingLow,
        priceType: 'RANGE',
        priceMin: rangePricingLow,
        priceMax: rangePricingHigh,
        mealType: 'ANYTIME',
        category: 'STARTER',
        imageUrl: 'https://example.invalid/libre.jpg',
      },
    })
  ).id;
  unclassifiedMealId = (
    await prisma.meal.create({
      data: {
        providerId,
        name: 'Ancien article non classé',
        description: 'Historique, jamais classé automatiquement',
        price: 1500,
        mealType: 'LUNCH',
        imageUrl: 'https://example.invalid/ancien.jpg',
      },
    })
  ).id;
  otherProviderMealId = (
    await prisma.meal.create({
      data: {
        providerId: otherProviderId,
        name: 'Plat autre resto',
        description: 'Ne doit jamais être accepté comme ajout',
        price: 1000,
        mealType: 'LUNCH',
        category: 'MAIN_COURSE',
        imageUrl: 'https://example.invalid/autre.jpg',
      },
    })
  ).id;
});

async function cleanupBonPlanFixtureEmails() {
  const prefixes = ['BON_PLAN_ORDER', 'BON_PLAN_REFUSAL', 'BON_PLAN_RECEIPT', 'BON_PLAN_REFUND', 'BON_PLAN_PAYOUT'];
  const where = { OR: prefixes.map((prefix) => ({ eventKey: { startsWith: `${prefix}:` } })) };
  await prisma.notification.deleteMany({ where });
  await prisma.junaEmailDelivery.deleteMany({ where });
}

afterAll(async () => {
  await cleanupBonPlanFixtureEmails();
  await prisma.bonPlanPayoutOrder.deleteMany({ where: { order: { userId } } });
  await prisma.bonPlanPayout.deleteMany({ where: { providerId: { in: [providerId, otherProviderId] } } });
  await prisma.bonPlanRefund.deleteMany({ where: { order: { userId } } });
  await prisma.supportTicket.deleteMany({ where: { userId } });
  await prisma.bonPlanOrderLine.deleteMany({ where: { order: { userId } } });
  await prisma.bonPlanOrder.deleteMany({ where: { userId } });
  await prisma.paymentAttempt.deleteMany({ where: { payment: { bonPlanCheckout: { userId } } } });
  await prisma.payment.deleteMany({ where: { bonPlanCheckout: { userId } } });
  await prisma.bonPlanCheckout.deleteMany({ where: { userId } });
  await prisma.mealPricing.deleteMany({ where: { mealId: variantMealId } });
  await prisma.meal.deleteMany({ where: { providerId: { in: [providerId, otherProviderId] } } });
  await prisma.provider.deleteMany({ where: { id: { in: [providerId, otherProviderId] } } });
  await prisma.city.delete({ where: { id: cityId } });
  await prisma.country.delete({ where: { id: countryId } });
  await prisma.user.deleteMany({ where: { id: { in: [userId, providerUserId, otherProviderUserId, adminId] } } });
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
});

// ── Catalogue ──────────────────────────────────────────────────────────────

test('le catalogue public ne sélectionne que les 3 derniers plats principaux actifs, par restaurant', async () => {
  const res = await request(app).get('/bons-plans').query({ limit: 50 });
  expect(res.status).toBe(200);
  const entry = res.body.data.items.find((item: any) => item.provider.id === providerId);
  expect(entry).toBeTruthy();
  const mealIds = entry.meals.map((m: any) => m.id);
  expect(mealIds).toEqual(expect.arrayContaining([mainMealId, variantMealId]));
  expect(mealIds).not.toContain(unclassifiedMealId); // non classé : jamais sélectionné (§3.4)
  expect(mealIds).not.toContain(addonMealId); // une boisson n'est jamais un Bon plan (§2.1)
});

test('le détail propose les ajouts actifs du même restaurant, groupés par catégorie, jamais ceux d\'un autre resto', async () => {
  const res = await request(app).get(`/bons-plans/${mainMealId}`);
  expect(res.status).toBe(200);
  const addonIds = res.body.data.addons.map((m: any) => m.id);
  expect(addonIds).toContain(addonMealId);
  expect(addonIds).toContain(rangeMealId);
  expect(addonIds).not.toContain(otherProviderMealId);
  expect(addonIds).not.toContain(mainMealId);
});

// ── Devis (quote) ────────────────────────────────────────────────────────

test('le devis retarife entièrement depuis la base : fixe, variante et montant libre', async () => {
  const res = await request(app)
    .post('/bons-plans/quotes')
    .set(auth())
    .send({
      providerId,
      lines: [
        { role: 'MAIN', mealId: variantMealId, pricingId: (await prisma.mealPricing.findFirstOrThrow({ where: { mealId: variantMealId, label: 'Entier' } })).id, quantity: 1 },
        { role: 'ADDON', mealId: addonMealId, quantity: 2 },
        { role: 'ADDON', mealId: rangeMealId, freeAmount: 400, quantity: 1 },
      ],
      deliveryMethod: 'PICKUP',
    });
  expect(res.status).toBe(200);
  // 3500 (variante Entier) + 500*2 (jus) + 400 (libre) = 4900 ; commission 5% = 245
  expect(res.body.data.totalAmount).toBe(4900);
  expect(res.body.data.commissionAmount).toBe(245);
  expect(res.body.data.netAmount).toBe(4655);
});

test('le devis rejette un montant libre hors bornes et un ajout d\'un autre restaurant', async () => {
  const outOfRange = await request(app)
    .post('/bons-plans/quotes')
    .set(auth())
    .send({ providerId, lines: [{ role: 'MAIN', mealId: mainMealId, quantity: 1 }, { role: 'ADDON', mealId: rangeMealId, freeAmount: 50, quantity: 1 }], deliveryMethod: 'PICKUP' });
  expect(outOfRange.status).toBe(400);

  const crossProvider = await request(app)
    .post('/bons-plans/quotes')
    .set(auth())
    .send({ providerId, lines: [{ role: 'MAIN', mealId: mainMealId, quantity: 1 }, { role: 'ADDON', mealId: otherProviderMealId, quantity: 1 }], deliveryMethod: 'PICKUP' });
  expect(crossProvider.status).toBe(400);

  const secondMain = await request(app)
    .post('/bons-plans/quotes')
    .set(auth())
    .send({ providerId, lines: [{ role: 'MAIN', mealId: mainMealId, quantity: 1 }, { role: 'ADDON', mealId: variantMealId, pricingId: (await prisma.mealPricing.findFirstOrThrow({ where: { mealId: variantMealId } })).id, quantity: 1 }], deliveryMethod: 'PICKUP' });
  expect(secondMain.status).toBe(400); // un deuxième plat principal en ajout n'est pas confirmé (§5)
});

// ── Achat, idempotence et webhook ───────────────────────────────────────

test('un achat confirmé immédiatement émet la commande avec le bon montant et la bonne commission', async () => {
  const reference = randomUUID();
  gateway.requestToPay.mockResolvedValueOnce({ reference, status: 'SUCCESSFUL', amount: 3000 } as any);
  gateway.getDepositStatus.mockResolvedValueOnce({ reference, status: 'SUCCESSFUL', amount: 3000 } as any);

  const res = await request(app).post('/bons-plans/checkouts').set(auth()).send(checkoutBody());
  expect(res.status).toBe(200);
  expect(res.body.data.status).toBe('SUCCESS');
  expect(res.body.data.orderId).toBeTruthy();

  const order = await prisma.bonPlanOrder.findUniqueOrThrow({ where: { id: res.body.data.orderId } });
  expect(order.totalAmount).toBe(3000);
  expect(order.commissionAmount).toBe(150); // 5% de 3000
  expect(order.netAmount).toBe(2850);
  expect(order.status).toBe('PAID');
  expect(order.orderNumber.startsWith('BP-')).toBe(true);

  const lines = await prisma.bonPlanOrderLine.findMany({ where: { orderId: order.id } });
  expect(lines).toHaveLength(1);
  expect(lines[0].role).toBe('MAIN');
  expect(lines[0].unitPrice).toBe(3000);

  expect(await prisma.junaEmailDelivery.count({ where: { eventKey: { startsWith: `BON_PLAN_ORDER:${order.id}:` } } })).toBe(3);
});

test('rejouer le même jeton client après succès ne rappelle jamais FeexPay et renvoie la même commande', async () => {
  const body = checkoutBody();
  const reference = randomUUID();
  gateway.requestToPay.mockResolvedValueOnce({ reference, status: 'SUCCESSFUL', amount: 3000 } as any);
  gateway.getDepositStatus.mockResolvedValueOnce({ reference, status: 'SUCCESSFUL', amount: 3000 } as any);
  const first = await request(app).post('/bons-plans/checkouts').set(auth()).send(body);
  expect(first.body.data.status).toBe('SUCCESS');

  gateway.requestToPay.mockClear();
  gateway.getDepositStatus.mockClear();
  gateway.requestToPay.mockRejectedValue(new Error('ne doit jamais être rappelé'));
  const replay = await request(app).post('/bons-plans/checkouts').set(auth()).send(body);
  expect(replay.status).toBe(200);
  expect(replay.body.data.orderId).toBe(first.body.data.orderId);
  expect(gateway.requestToPay).not.toHaveBeenCalled();
});

test('le même jeton avec une composition différente est un conflit explicite, sans appel FeexPay', async () => {
  const clientRequestId = randomUUID();
  await request(app).post('/bons-plans/checkouts').set(auth()).send(checkoutBody({ clientRequestId, lines: [{ role: 'MAIN', mealId: mainMealId, quantity: 1 }] }));
  gateway.requestToPay.mockClear();
  const conflict = await request(app)
    .post('/bons-plans/checkouts')
    .set(auth())
    .send(checkoutBody({ clientRequestId, lines: [{ role: 'MAIN', mealId: mainMealId, quantity: 2 }] }));
  expect(conflict.status).toBe(409);
  expect(gateway.requestToPay).not.toHaveBeenCalled();
});

test('le webhook partagé ne traite un paiement Bons plans qu\'après avoir écarté abonnement/QResto/Juna', async () => {
  const reference = randomUUID();
  gateway.requestToPay.mockResolvedValueOnce({ reference, status: 'PENDING' } as any);
  const res = await request(app).post('/bons-plans/checkouts').set(auth()).send(checkoutBody());
  expect(res.body.data.status).toBe('PROCESSING');

  gateway.getDepositStatus.mockResolvedValueOnce({ reference, status: 'SUCCESSFUL', amount: 3000 } as any);
  const hookRes = await webhook().send({ reference, status: 'SUCCESSFUL', amount: 3000 });
  expect(hookRes.status).toBe(200);
  expect(hookRes.body.data.received).toBe(true);

  const order = await prisma.bonPlanOrder.findFirstOrThrow({ where: { checkoutId: res.body.data.checkoutId } });
  expect(order.status).toBe('PAID');
});

// ── Cycle de vie de la commande ───────────────────────────────────────────

async function createPaidOrder() {
  const reference = randomUUID();
  gateway.requestToPay.mockResolvedValueOnce({ reference, status: 'SUCCESSFUL', amount: 3000 } as any);
  gateway.getDepositStatus.mockResolvedValueOnce({ reference, status: 'SUCCESSFUL', amount: 3000 } as any);
  const res = await request(app).post('/bons-plans/checkouts').set(auth()).send(checkoutBody());
  return res.body.data.orderId as string;
}

test('le restaurant accepte puis le client confirme la réception', async () => {
  const orderId = await createPaidOrder();
  const accepted = await bonPlanOrderService.accept(orderId, providerUserId);
  expect(accepted.status).toBe('ACCEPTED');
  const idempotent = await bonPlanOrderService.accept(orderId, providerUserId);
  expect(idempotent.status).toBe('ACCEPTED');

  const received = await bonPlanOrderService.confirmReceived(orderId, userId);
  expect(received.status).toBe('COMPLETED');
  expect(received.receivedConfirmedBy).toBe('CLIENT');
});

test('un refus après paiement ouvre automatiquement un remboursement et bloque le règlement', async () => {
  const orderId = await createPaidOrder();
  const refused = await bonPlanOrderService.refuse(orderId, providerUserId, 'Rupture de stock');
  expect(refused.status).toBe('REFUND_PENDING');
  expect(refused.payoutBlockedAt).toBeTruthy();

  const refund = await prisma.bonPlanRefund.findUniqueOrThrow({ where: { orderId } });
  expect(refund.status).toBe('OPEN');
  expect(refund.amount).toBe(3000);

  const confirmed = await bonPlanRefundService.confirm(refund.id, adminId, { reference: 'EXT-REF-1' });
  expect(confirmed.status).toBe('CONFIRMED');
  const finalOrder = await prisma.bonPlanOrder.findUniqueOrThrow({ where: { id: orderId } });
  expect(finalOrder.status).toBe('REFUNDED');
});

test('un remboursement refuse un montant différent du montant dû', async () => {
  const orderId = await createPaidOrder();
  const refused = await bonPlanOrderService.refuse(orderId, providerUserId);
  const refund = await prisma.bonPlanRefund.findUniqueOrThrow({ where: { orderId: refused.id } });
  await expect(bonPlanRefundService.confirm(refund.id, adminId, { amount: 1, reference: 'EXT-REF-2' })).rejects.toThrow();
});

test('une réclamation ouverte bloque la confirmation de réception', async () => {
  const orderId = await createPaidOrder();
  await bonPlanOrderService.accept(orderId, providerUserId);
  await prisma.supportTicket.create({
    data: { userId, bonPlanOrderId: orderId, category: 'QUALITY', subject: 'Plat froid', description: 'Le plat est arrivé froid' },
  });
  await expect(bonPlanOrderService.confirmReceived(orderId, userId)).rejects.toThrow();
});

// ── Lot de versement ───────────────────────────────────────────────────────

test('un lot de règlement regroupe les commandes reçues et se confirme manuellement', async () => {
  const orderId = await createPaidOrder();
  await bonPlanOrderService.accept(orderId, providerUserId);
  await bonPlanOrderService.confirmReceived(orderId, userId);

  const due = await bonPlanPayoutService.listDue(providerId);
  expect(due.orders.map((o) => o.id)).toContain(orderId);

  const lot = await bonPlanPayoutService.createLot(providerId);
  expect(lot.payoutOrders.some((po) => po.orderId === orderId)).toBe(true);
  const expectedTotal = lot.payoutOrders.reduce((sum, po) => sum + po.amount, 0);

  const confirmed = await bonPlanPayoutService.confirmManualLot(lot.id, adminId, { reference: 'PAYOUT-REF-1' });
  expect(confirmed.status).toBe('SUCCESS');
  expect(confirmed.amount).toBe(expectedTotal);

  const stillDue = await bonPlanPayoutService.listDue(providerId);
  expect(stillDue.orders.map((o) => o.id)).not.toContain(orderId);
});

// ── Régressions signalées en revue ──────────────────────────────────────

test('un prix qui a changé depuis le devis ne débite jamais le nouveau montant sans confirmation', async () => {
  const meal = await prisma.meal.create({
    data: {
      providerId,
      name: 'Plat revu en prix',
      description: 'Pour le test de dérive de prix',
      price: 3000,
      mealType: 'LUNCH',
      category: 'MAIN_COURSE',
      imageUrl: 'https://example.invalid/drift.jpg',
    },
  });
  try {
    const quote = await request(app)
      .post('/bons-plans/quotes')
      .set(auth())
      .send({ providerId, lines: [{ role: 'MAIN', mealId: meal.id, quantity: 1 }], deliveryMethod: 'PICKUP' });
    expect(quote.body.data.totalAmount).toBe(3000);

    await prisma.meal.update({ where: { id: meal.id }, data: { price: 4000 } });

    const clientRequestId = randomUUID();
    const res = await request(app)
      .post('/bons-plans/checkouts')
      .set(auth())
      .send(
        checkoutBody({
          clientRequestId,
          lines: [{ role: 'MAIN', mealId: meal.id, quantity: 1 }],
          expectedTotalAmount: quote.body.data.totalAmount,
        })
      );
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('BON_PLAN_QUOTE_PRICE_CHANGED');
    expect(gateway.requestToPay).not.toHaveBeenCalled();
    expect(await prisma.bonPlanCheckout.findUnique({ where: { clientRequestId } })).toBeNull();
  } finally {
    await prisma.meal.delete({ where: { id: meal.id } });
  }
});

test('un plat supprimé pendant le paiement n\'empêche jamais la commande de se créer', async () => {
  const meal = await prisma.meal.create({
    data: {
      providerId,
      name: 'Plat supprimé en vol',
      description: 'Pour le test de suppression pendant le paiement',
      price: 1200,
      mealType: 'LUNCH',
      category: 'MAIN_COURSE',
      imageUrl: 'https://example.invalid/deleted.jpg',
    },
  });
  const reference = randomUUID();
  gateway.requestToPay.mockResolvedValueOnce({ reference, status: 'PENDING' } as any);
  const res = await request(app)
    .post('/bons-plans/checkouts')
    .set(auth())
    .send(checkoutBody({ lines: [{ role: 'MAIN', mealId: meal.id, quantity: 1 }], expectedTotalAmount: 1200 }));
  expect(res.body.data.status).toBe('PROCESSING');

  await prisma.meal.delete({ where: { id: meal.id } });

  gateway.getDepositStatus.mockResolvedValueOnce({ reference, status: 'SUCCESSFUL', amount: 1200 } as any);
  const hookRes = await webhook().send({ reference, status: 'SUCCESSFUL', amount: 1200 });
  expect(hookRes.status).toBe(200);

  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: res.body.data.paymentId } });
  expect(payment.status).toBe('SUCCESS');
  const order = await prisma.bonPlanOrder.findFirstOrThrow({ where: { checkoutId: res.body.data.checkoutId } });
  expect(order.status).toBe('PAID');
  const [line] = await prisma.bonPlanOrderLine.findMany({ where: { orderId: order.id } });
  // mealId n'est jamais une FK (voir schema.prisma) : conservé tel quel même
  // si le plat n'existe plus, la ligne reste lisible via ses instantanés.
  expect(line.mealId).toBe(meal.id);
  expect(line.mealNameSnapshot).toBe('Plat supprimé en vol');
  expect(line.unitPrice).toBe(1200);
});

test('rejouer une demande déjà payée réussit même si le plat a été désactivé entre-temps', async () => {
  const meal = await prisma.meal.create({
    data: {
      providerId,
      name: 'Plat désactivé après coup',
      description: 'Pour le test de reprise après désactivation',
      price: 1800,
      mealType: 'LUNCH',
      category: 'MAIN_COURSE',
      imageUrl: 'https://example.invalid/deactivated.jpg',
    },
  });
  const body = checkoutBody({ lines: [{ role: 'MAIN', mealId: meal.id, quantity: 1 }], expectedTotalAmount: 1800 });
  const reference = randomUUID();
  gateway.requestToPay.mockResolvedValueOnce({ reference, status: 'SUCCESSFUL', amount: 1800 } as any);
  gateway.getDepositStatus.mockResolvedValueOnce({ reference, status: 'SUCCESSFUL', amount: 1800 } as any);
  const first = await request(app).post('/bons-plans/checkouts').set(auth()).send(body);
  expect(first.body.data.status).toBe('SUCCESS');

  await prisma.meal.update({ where: { id: meal.id }, data: { isActive: false } });

  gateway.requestToPay.mockClear();
  const replay = await request(app).post('/bons-plans/checkouts').set(auth()).send(body);
  expect(replay.status).toBe(200);
  expect(replay.body.data.orderId).toBe(first.body.data.orderId);
  expect(gateway.requestToPay).not.toHaveBeenCalled();
});

test('une réclamation rouverte rebloque le règlement déjà levé', async () => {
  const orderId = await createPaidOrder();
  await bonPlanOrderService.accept(orderId, providerUserId);
  await bonPlanOrderService.confirmReceived(orderId, userId);

  const ticket = await bonPlanTicketService.create(userId, orderId, {
    category: 'QUALITY',
    subject: 'Erreur de commande',
    description: 'Mauvais plat livré',
  });
  let order = await prisma.bonPlanOrder.findUniqueOrThrow({ where: { id: orderId } });
  expect(order.payoutBlockedAt).toBeTruthy();

  await bonPlanTicketService.resolve(ticket.id, adminId, 'ADMIN', { status: 'RESOLVED' });
  order = await prisma.bonPlanOrder.findUniqueOrThrow({ where: { id: orderId } });
  expect(order.payoutBlockedAt).toBeNull();

  await bonPlanTicketService.resolve(ticket.id, adminId, 'ADMIN', { status: 'IN_PROGRESS' });
  order = await prisma.bonPlanOrder.findUniqueOrThrow({ where: { id: orderId } });
  expect(order.payoutBlockedAt).toBeTruthy();
});

test('un prix catalogue décimal est rejeté, jamais silencieusement arrondi', async () => {
  const meal = await prisma.meal.create({
    data: {
      providerId,
      name: 'Plat prix décimal',
      description: 'Pour le test de rejet des prix décimaux',
      price: 3000.7,
      mealType: 'LUNCH',
      category: 'MAIN_COURSE',
      imageUrl: 'https://example.invalid/decimal.jpg',
    },
  });
  try {
    const res = await request(app)
      .post('/bons-plans/quotes')
      .set(auth())
      .send({ providerId, lines: [{ role: 'MAIN', mealId: meal.id, quantity: 1 }], deliveryMethod: 'PICKUP' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BON_PLAN_MEAL_PRICE_UNDETERMINED');
  } finally {
    await prisma.meal.delete({ where: { id: meal.id } });
  }
});

test('un remboursement ne peut pas être ouvert une fois le règlement du restaurant déjà versé', async () => {
  const orderId = await createPaidOrder();
  await bonPlanOrderService.accept(orderId, providerUserId);
  await bonPlanOrderService.confirmReceived(orderId, userId);
  const lot = await bonPlanPayoutService.createLot(providerId);
  await bonPlanPayoutService.confirmManualLot(lot.id, adminId, { reference: 'PAYOUT-REF-SETTLED' });

  await expect(bonPlanRefundService.open(orderId, { reason: 'Réclamation tardive' })).rejects.toMatchObject({
    code: 'BON_PLAN_ORDER_SETTLEMENT_REQUIRES_MANUAL_REVIEW',
  });
  const order = await prisma.bonPlanOrder.findUniqueOrThrow({ where: { id: orderId } });
  expect(order.status).toBe('COMPLETED');
  expect(await prisma.bonPlanRefund.findUnique({ where: { orderId } })).toBeNull();
});

test('le filtre de catégorie de /meals atteint bien le service', async () => {
  const res = await request(app).get('/meals').query({ providerId, category: 'DRINK' });
  expect(res.status).toBe(200);
  const ids = res.body.data.map((m: any) => m.id);
  expect(ids).toContain(addonMealId);
  expect(ids).not.toContain(mainMealId);
});

test('rejouer un jeton après un échec définitif revalide le nouveau prix attendu avant tout nouvel appel FeexPay', async () => {
  const clientRequestId = randomUUID();
  gateway.requestToPay.mockRejectedValueOnce(new FeexPayRequestError(true, { status: 400 }));
  const first = await request(app).post('/bons-plans/checkouts').set(auth()).send(checkoutBody({ clientRequestId }));
  expect(first.body.data.status).toBe('FAILED');

  gateway.requestToPay.mockClear();
  const replay = await request(app)
    .post('/bons-plans/checkouts')
    .set(auth())
    .send(checkoutBody({ clientRequestId, expectedTotalAmount: 1000 }));
  expect(replay.status).toBe(409);
  expect(replay.body.error.code).toBe('BON_PLAN_QUOTE_PRICE_CHANGED');
  expect(gateway.requestToPay).not.toHaveBeenCalled();
});

test('omettre la variante choisie lors d\'un rejeu n\'est jamais traité comme la même demande', async () => {
  const pricing = await prisma.mealPricing.findFirstOrThrow({ where: { mealId: variantMealId, label: 'Entier' } });
  const clientRequestId = randomUUID();
  gateway.requestToPay.mockResolvedValueOnce({ reference: randomUUID(), status: 'PENDING' } as any);
  const first = await request(app)
    .post('/bons-plans/checkouts')
    .set(auth())
    .send(
      checkoutBody({
        clientRequestId,
        lines: [{ role: 'MAIN', mealId: variantMealId, pricingId: pricing.id, quantity: 1 }],
        expectedTotalAmount: 3500,
      })
    );
  expect(first.body.data.status).toBe('PROCESSING');

  gateway.requestToPay.mockClear();
  const replay = await request(app)
    .post('/bons-plans/checkouts')
    .set(auth())
    .send(
      checkoutBody({
        clientRequestId,
        lines: [{ role: 'MAIN', mealId: variantMealId, quantity: 1 }],
        expectedTotalAmount: 3500,
      })
    );
  expect(replay.status).toBe(409);
  expect(replay.body.error.code).toBe('BON_PLAN_CHECKOUT_REQUEST_CONFLICT');
  expect(gateway.requestToPay).not.toHaveBeenCalled();
});


test('public preview prices the main dish and optional additions without reception or authentication', async () => {
  const response = await request(app).post('/bons-plans/preview').send({
    providerId,
    lines: [{ role: 'MAIN', mealId: mainMealId, quantity: 2 }, { role: 'ADDON', mealId: addonMealId, quantity: 1 }],
  });
  expect(response.status).toBe(200);
  expect(response.body.data.totalAmount).toBe(6500);
  expect(response.body.data.commissionAmount).toBe(325);
  expect(response.body.data.lines).toHaveLength(2);
  expect(response.body.data.provider).toBeUndefined();
  expect(response.body.data.deliveryMethod).toBeUndefined();
  expect(gateway.requestToPay).not.toHaveBeenCalled();
});

test('preview rejects foreign additions and payment fields; final quote and checkout keep requiring real reception', async () => {
  const foreign = await request(app).post('/bons-plans/preview').send({ providerId, lines: [
    { role: 'MAIN', mealId: mainMealId }, { role: 'ADDON', mealId: otherProviderMealId },
  ] });
  expect(foreign.status).toBe(400);
  const extra = await request(app).post('/bons-plans/preview').send({ providerId, lines: [{ role: 'MAIN', mealId: mainMealId }], phoneNumber: '0166000000' });
  expect(extra.status).toBe(400);
  const noAddress = await request(app).post('/bons-plans/quotes').set(auth()).send({ providerId, lines: [{ role: 'MAIN', mealId: mainMealId }], deliveryMethod: 'DELIVERY' });
  expect(noAddress.status).toBe(400);
  const body = checkoutBody();
  const { deliveryMethod, ...withoutReception } = body;
  const checkout = await request(app).post('/bons-plans/checkouts').set(auth()).send(withoutReception);
  expect(checkout.status).toBe(400);
  expect(gateway.requestToPay).not.toHaveBeenCalled();
});
