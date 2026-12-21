import { Prisma } from '@prisma/client';
import prisma from '@/config/database';

/** Call before deleting the fixture's checkouts, orders or payout lots. */
export async function cleanupJunaFixtureEmails(userIds: string[], providerIds: string[]) {
  const [checkouts, orders, payouts] = await Promise.all([
    prisma.junaCheckout.findMany({ where: { userId: { in: userIds } }, select: { id: true } }),
    prisma.order.findMany({ where: { userId: { in: userIds }, junaPurchaseId: { not: null } }, select: { id: true } }),
    prisma.payout.findMany({ where: { providerId: { in: providerIds }, orderId: null }, select: { id: true } }),
  ]);
  const prefixes = [
    ...checkouts.map(row => `JUNA_PURCHASE:${row.id}:`),
    ...orders.map(row => `JUNA_RECEIPT:${row.id}:`),
    ...payouts.map(row => `JUNA_PAYOUT:${row.id}:`),
  ];
  if (!prefixes.length) return;
  // Includes admin copies. Never select by email: suites can share a recipient.
  const where: Prisma.JunaEmailDeliveryWhereInput = {
    OR: prefixes.map(prefix => ({ eventKey: { startsWith: prefix } })),
  };
  await prisma.junaEmailDelivery.deleteMany({ where });
  expect(await prisma.junaEmailDelivery.count({ where })).toBe(0);
}
