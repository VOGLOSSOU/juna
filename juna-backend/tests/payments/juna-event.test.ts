import { randomUUID } from 'crypto';
import prisma from '@/config/database';
import eventService from '@/services/juna-event.service';
import { sendJunaEventEmail } from '@/services/email.service';
jest.mock('@/services/email.service', () => ({ sendJunaEventEmail: jest.fn() }));
jest.mock('@/services/payment-email.service', () => ({ paymentEmailsEnabled: () => true, paymentEmailRecipient: () => 'admin@test.local' }));
const sender = jest.mocked(sendJunaEventEmail);
const ids: string[] = [];
async function delivery() {
  const event = await prisma.junaEmailDelivery.create({ data: { eventKey: `TEST:${randomUUID()}`, email: 'test@example.invalid', title: 'Test Juna', message: 'Test only' } });
  ids.push(event.id); return event;
}
afterEach(() => jest.resetAllMocks());
afterAll(async () => { await prisma.junaEmailDelivery.deleteMany({ where: { id: { in: ids } } }); await prisma.$disconnect(); });

test('concurrent deliveries and replays send one email with a stable provider idempotency key', async () => {
  const event = await delivery();
  sender.mockResolvedValue(undefined);
  await Promise.all([eventService.deliver(event.id), eventService.deliver(event.id)]);
  await eventService.deliver(event.id);
  expect(sender).toHaveBeenCalledTimes(1);
  expect(sender.mock.calls[0][1].id).toBe(event.id);
  expect((await prisma.junaEmailDelivery.findUniqueOrThrow({ where: { id: event.id } })).sentAt).not.toBeNull();
});

test('a failed recipient retries independently without resending successful deliveries', async () => {
  const first = await delivery(), second = await delivery();
  sender.mockRejectedValueOnce(new Error('Brevo unavailable')).mockResolvedValue(undefined);
  expect(await eventService.deliver(first.id)).toBe(false);
  expect(await eventService.deliver(second.id)).toBe(true);
  expect(await eventService.deliver(first.id)).toBe(false); // backoff
  await prisma.junaEmailDelivery.update({ where: { id: first.id }, data: { nextAttemptAt: new Date(0) } });
  expect(await eventService.deliver(first.id)).toBe(true);
  expect(await eventService.deliver(second.id)).toBe(false);
  expect(sender).toHaveBeenCalledTimes(3);
  expect(sender.mock.calls[0][1].id).toBe(sender.mock.calls[2][1].id);
});

test('an expired worker lease is recovered after a crash', async () => {
  const event = await delivery();
  await prisma.junaEmailDelivery.update({ where: { id: event.id }, data: { claimToken: randomUUID(), nextAttemptAt: new Date(0) } });
  sender.mockResolvedValue(undefined);
  expect(await eventService.deliver(event.id)).toBe(true);
});


test('the outbox entry is rolled back with its business transaction', async () => {
  const eventKey = `TEST:${randomUUID()}`;
  await expect(prisma.$transaction(async tx => {
    await tx.junaEmailDelivery.create({ data: { eventKey, email: 'test@example.invalid', title: 'Rollback', message: 'Must not be sent' } });
    throw new Error('Business rollback');
  })).rejects.toThrow('Business rollback');
  expect(await prisma.junaEmailDelivery.count({ where: { eventKey } })).toBe(0);
  expect(sender).not.toHaveBeenCalled();
});
