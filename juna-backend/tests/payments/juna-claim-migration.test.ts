import fs from 'fs';
import path from 'path';
import prisma from '@/config/database';

afterAll(async () => prisma.$disconnect());

test('migration holds late acceptance and historical claims without changing ordinary or subscription orders', async () => {
  await prisma.$transaction(async tx => {
    await tx.$executeRawUnsafe('CREATE SCHEMA juna_claim_migration_test');
    await tx.$executeRawUnsafe('SET LOCAL search_path TO juna_claim_migration_test, public');
    await tx.$executeRawUnsafe(`CREATE TABLE orders (id INTEGER PRIMARY KEY, "junaPurchaseId" TEXT,
      "acceptedAt" TIMESTAMP, "autoConfirmAt" TIMESTAMP, "receivedConfirmedAt" TIMESTAMP)`);
    await tx.$executeRawUnsafe(`CREATE TABLE support_tickets (id INTEGER PRIMARY KEY, "orderId" INTEGER, status TEXT)`);
    await tx.$executeRawUnsafe(`INSERT INTO orders VALUES
      (1, 'pass', '2026-12-20 12:00', '2026-12-20 10:00', NULL),
      (2, 'pass', '2026-12-20 09:00', '2026-12-20 10:00', NULL),
      (3, 'pass', '2026-12-20 09:00', '2026-12-20 10:00', NULL),
      (4, 'pass', '2026-12-20 09:00', '2026-12-20 10:00', '2026-12-20 09:30'),
      (5, NULL, '2026-12-20 12:00', '2026-12-20 10:00', NULL)`);
    await tx.$executeRawUnsafe(`INSERT INTO support_tickets VALUES (1, 2, 'RESOLVED'), (2, 4, 'OPEN'), (3, 5, 'OPEN')`);
    const sql = fs.readFileSync(path.join(__dirname,
      '../../prisma/migrations/20261221010000_juna_receipt_and_claim_holds/migration.sql'), 'utf8');
    for (const statement of sql.replace(/^--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean)) {
      await tx.$executeRawUnsafe(statement);
    }
    const rows = await tx.$queryRaw<Array<{ id: number; junaAutoConfirmBlockReason: string | null; junaAutoConfirmBlockedAt: Date | null; junaPayoutBlockedAt: Date | null }>>`
      SELECT id, "junaAutoConfirmBlockReason", "junaAutoConfirmBlockedAt", "junaPayoutBlockedAt" FROM orders ORDER BY id`;
    expect(rows[0].junaAutoConfirmBlockReason).toBe('LATE_ACCEPTANCE');
    expect(rows[1].junaAutoConfirmBlockReason).toBe('CLAIM');
    expect(rows[1].junaPayoutBlockedAt).not.toBeNull();
    expect(rows[2].junaAutoConfirmBlockedAt).toBeNull();
    expect(rows[3].junaPayoutBlockedAt).not.toBeNull();
    expect(rows[4].junaAutoConfirmBlockedAt).toBeNull();
    expect(rows[4].junaPayoutBlockedAt).toBeNull();
    await tx.$executeRawUnsafe('DROP SCHEMA juna_claim_migration_test CASCADE');
  });
});
