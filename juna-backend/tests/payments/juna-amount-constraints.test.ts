import fs from 'fs';
import path from 'path';
import prisma from '@/config/database';

const schema = 'juna_amount_bounds_test';
beforeAll(async () => {
  await prisma.$transaction(async tx => {
    await tx.$executeRawUnsafe(`CREATE SCHEMA ${schema}`);
    await tx.$executeRawUnsafe(`SET LOCAL search_path TO ${schema}, public`);
    await tx.$executeRawUnsafe('CREATE TABLE orders (id INTEGER PRIMARY KEY, "junaPurchaseId" TEXT, amount DOUBLE PRECISION NOT NULL, "providerAmount" DOUBLE PRECISION NOT NULL)');
    await tx.$executeRawUnsafe('CREATE TABLE payments (id INTEGER PRIMARY KEY, "junaCheckoutId" TEXT, amount DOUBLE PRECISION NOT NULL)');
    await tx.$executeRawUnsafe('CREATE TABLE payouts (id INTEGER PRIMARY KEY, "orderId" TEXT, amount DOUBLE PRECISION NOT NULL)');
    for (const name of ['20261221040000_juna_integer_amounts', '20261221050000_juna_amount_bounds_and_finiteness']) {
      const sql = fs.readFileSync(path.join(__dirname, '../../prisma/migrations', name, 'migration.sql'), 'utf8');
      for (const statement of sql.replace(/^--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean)) await tx.$executeRawUnsafe(statement);
    }
    await tx.$executeRawUnsafe("INSERT INTO orders VALUES (1, 'pass', 1000, 950), (2, NULL, 1000.5, 950.25)");
    await tx.$executeRawUnsafe("INSERT INTO payments VALUES (1, 'checkout', 1000), (2, NULL, 1000.5)");
    await tx.$executeRawUnsafe("INSERT INTO payouts VALUES (1, NULL, 950), (2, 'subscription-order', 950.25)");
  });
});
afterAll(async () => {
  await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await prisma.$disconnect();
});
const fields = [ ['orders', 'amount'], ['orders', 'providerAmount'], ['payments', 'amount'], ['payouts', 'amount'] ];
for (const [table, field] of fields) {
  test.each(['NaN', 'Infinity', '-Infinity', '-1', '0.5', '2147483648'])(`${table}.${field} rejects invalid Juna amount %s`, async value => {
    await expect(prisma.$executeRawUnsafe(`UPDATE ${schema}.${table} SET "${field}" = $1::double precision WHERE id = 1`, value))
      .rejects.toThrow(/check constraint/i);
  });
  test(`${table}.${field} accepts whole bounds and leaves subscription amounts unchanged`, async () => {
    await prisma.$executeRawUnsafe(`UPDATE ${schema}.${table} SET "${field}" = 0 WHERE id = 1`);
    await prisma.$executeRawUnsafe(`UPDATE ${schema}.${table} SET "${field}" = 2147483647 WHERE id = 1`);
    const [legacy] = await prisma.$queryRawUnsafe<Array<{ amount: number }>>(`SELECT "${field}" AS amount FROM ${schema}.${table} WHERE id = 2`);
    expect(legacy.amount % 1).not.toBe(0);
  });
}
