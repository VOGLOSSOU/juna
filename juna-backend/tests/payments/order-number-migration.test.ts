import fs from 'fs';
import path from 'path';
import prisma from '@/config/database';

afterAll(async () => prisma.$disconnect());

test('migration seeds above existing suffixes and backfills only reconstructible Juna intents', async () => {
  await prisma.$transaction(async tx => {
    await tx.$executeRawUnsafe('CREATE SCHEMA order_sequence_migration_test');
    await tx.$executeRawUnsafe('SET LOCAL search_path TO order_sequence_migration_test, public');
    await tx.$executeRawUnsafe(`CREATE TABLE orders (
      id INTEGER PRIMARY KEY, "orderNumber" TEXT, "junaPurchaseId" UUID, "mealId" UUID,
      "junaQuantity" INTEGER, "deliveryMethod" TEXT, "deliveryAddress" TEXT,
      "deliveryCity" TEXT, "pickupLocation" TEXT)`);
    await tx.$executeRawUnsafe(`INSERT INTO orders VALUES
      (1, 'ORD-202612-00001', NULL, NULL, NULL, 'PICKUP', NULL, NULL, NULL),
      (2, 'ORD-202612-00050', '00000000-0000-0000-0000-000000000001',
       '00000000-0000-0000-0000-000000000002', 2, 'DELIVERY', '  Rue A  ', '  ', NULL),
      (3, 'IMPORTED-NONNUMERIC', NULL, NULL, NULL, 'PICKUP', NULL, NULL, NULL),
      (4, 'ORD-202611-00010', '00000000-0000-0000-0000-000000000001',
       NULL, 1, 'PICKUP', NULL, NULL, NULL)`);
    const sql = fs.readFileSync(path.join(__dirname,
      '../../prisma/migrations/20261221000000_order_sequence_and_juna_request_snapshot/migration.sql'), 'utf8');
    // This fixture already runs inside an isolated transaction.
    for (const statement of sql.replace(/^--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean)) {
      if (statement === 'BEGIN' || statement === 'COMMIT') continue;
      if (statement.startsWith('SELECT')) await tx.$queryRawUnsafe(statement);
      else await tx.$executeRawUnsafe(statement);
    }
    const [next] = await tx.$queryRaw<Array<{ value: bigint }>>`SELECT nextval('order_number_seq'::regclass) AS value`;
    expect(next.value.toString()).toBe('51');
    const rows = await tx.$queryRaw<Array<{ id: number; junaRequestSnapshot: any }>>`SELECT id, "junaRequestSnapshot" FROM orders ORDER BY id`;
    expect(rows).toHaveLength(4);
    expect(rows[0].junaRequestSnapshot).toBeNull();
    expect(rows[1].junaRequestSnapshot).toMatchObject({ version: 1, quantity: 2,
      mealId: '00000000-0000-0000-0000-000000000002', deliveryAddress: 'Rue A', deliveryCity: null });
    expect(rows[3].junaRequestSnapshot).toBeNull();
    await tx.$executeRawUnsafe('DROP SCHEMA order_sequence_migration_test CASCADE');
  });
});
