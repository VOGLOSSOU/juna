import { randomUUID } from 'crypto';
import express from 'express';
import request from 'supertest';
import prisma from '@/config/database';
import routes from '@/routes/bon-plan.routes';
import { errorHandler } from '@/middlewares/error.middleware';

const app = express();
app.use('/bons-plans', routes);
app.use(errorHandler);
const users = Array.from({ length: 4 }, () => randomUUID());
let countryId: string, cityId: string, otherCityId: string;
let a: string, b: string;
const ids: Record<string, string> = {};

beforeAll(async () => {
  await prisma.user.createMany({ data: users.map(id => ({ id, email: `${id}@test.local`, name: 'Catalogue', password: 'unused' })) });
  countryId = (await prisma.country.create({ data: { code: randomUUID().slice(0, 8), translations: { fr: 'Test' } } })).id;
  cityId = (await prisma.city.create({ data: { countryId, name: 'A' } })).id;
  otherCityId = (await prisma.city.create({ data: { countryId, name: 'B' } })).id;
  const providers = [];
  for (let i = 0; i < 4; i++) providers.push(await prisma.provider.create({ data: {
    userId: users[i], businessName: `Catalogue ${i}`, businessAddress: 'Test', logo: '',
    cityId: i === 2 ? otherCityId : cityId, status: i === 3 ? 'PENDING' : 'APPROVED',
    acceptsDelivery: i === 0, acceptsPickup: i === 1,
  } }));
  a = providers[0].id; b = providers[1].id;
  const fixtures = [
    { key: 'old', providerId: a, price: 1, day: 1, name: 'Ancien caché' },
    { key: 'range', providerId: a, price: 9999, day: 2, priceType: 'RANGE' as const, priceMin: 700, priceMax: 4000 },
    { key: 'variant', providerId: a, price: 100, day: 3, priceType: 'MULTIPLE' as const },
    { key: 'fixed', providerId: a, price: 3000, day: 4, name: 'Riz 100% maison' },
    { key: 'second', providerId: b, price: 900, day: 5 },
    { key: 'drink', providerId: b, price: 5, day: 6, category: 'DRINK' as const },
    { key: 'city', providerId: providers[2].id, price: 2, day: 7 },
    { key: 'pending', providerId: providers[3].id, price: 3, day: 8 },
  ];
  for (const item of fixtures) {
    const { key, day, ...fields } = item;
    const meal = await prisma.meal.create({ data: { name: key, description: '', mealType: 'LUNCH', category: 'MAIN_COURSE',
      ...fields, createdAt: new Date(`2020-01-${String(day).padStart(2, '0')}T12:00:00Z`) } });
    ids[key] = meal.id;
    if (key === 'variant') await prisma.mealPricing.createMany({ data: [
      { mealId: meal.id, label: 'Grande', price: 5000 }, { mealId: meal.id, label: 'Petite', price: 1000 },
    ] });
  }
});
afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  if (countryId) await prisma.country.delete({ where: { id: countryId } });
  await prisma.$disconnect();
});
async function list(query: Record<string, unknown> = {}) {
  const res = await request(app).get('/bons-plans').query({ cityId, view: 'meals', ...query });
  expect(res.status).toBe(200);
  return res.body.data;
}
const mealIds = (data: any) => data.items.flatMap((item: any) => item.meals.map((meal: any) => meal.id));

test('global ascending/descending prices use the minimum variant/range and only featured meals', async () => {
  expect(mealIds(await list({ sort: 'price_asc' }))).toEqual([ids.range, ids.second, ids.variant, ids.fixed]);
  expect(mealIds(await list({ sort: 'price_desc' }))).toEqual([ids.fixed, ids.variant, ids.second, ids.range]);
});
test('recent and oldest order creation dates across restaurants', async () => {
  expect(mealIds(await list())).toEqual([ids.second, ids.fixed, ids.variant, ids.range]);
  expect(mealIds(await list({ sort: 'oldest' }))).toEqual([ids.range, ids.variant, ids.fixed, ids.second]);
});
test('sorting happens before pagination, with exact filtered totals and no duplicates', async () => {
  const first = await list({ sort: 'price_asc', limit: 2 });
  const second = await list({ sort: 'price_asc', limit: 2, page: 2 });
  expect(first.total).toBe(4); expect(first.totalPages).toBe(2);
  expect([...mealIds(first), ...mealIds(second)]).toEqual([ids.range, ids.second, ids.variant, ids.fixed]);
});
test('searches meal and restaurant names after top-3 selection; wildcard input stays literal', async () => {
  expect(mealIds(await list({ search: 'riz' }))).toEqual([ids.fixed]);
  expect(mealIds(await list({ search: 'CATALOGUE 0' }))).toEqual([ids.fixed, ids.variant, ids.range]);
  expect((await list({ search: 'Ancien caché' })).total).toBe(0);
  expect(mealIds(await list({ search: '%' }))).toEqual([ids.fixed]);
});
test('reception combines with city and search; pending restaurants and drinks stay excluded', async () => {
  expect((await list({ deliveryMethod: 'DELIVERY' })).total).toBe(3);
  expect(mealIds(await list({ deliveryMethod: 'PICKUP' }))).toEqual([ids.second]);
  expect((await list({ deliveryMethod: 'PICKUP', search: 'riz' })).total).toBe(0);
});
test('legacy consumers still receive restaurant groups without any new query parameter', async () => {
  const res = await request(app).get('/bons-plans').query({ cityId });
  expect(res.status).toBe(200);
  expect(res.body.data.total).toBe(2);
  expect(res.body.data.items[0].provider.id).toBe(a);
  expect(res.body.data.items[0].meals).toHaveLength(3);
});
test('invalid sort, mode, or excessive search is rejected at the public route', async () => {
  for (const query of [{ sort: 'invalid' }, { deliveryMethod: 'CASH' }, { search: 'x'.repeat(101) }]) {
    expect((await request(app).get('/bons-plans').query(query)).status).toBe(400);
  }
});
