jest.mock('@/services/juna-event.service', () => ({ __esModule: true, default: { processPending: jest.fn().mockResolvedValue(undefined) } }));
import cron from 'node-cron';
import { startCronJobs } from '@/jobs/cron.jobs';
import lotService from '@/services/juna-payout-lot.service';
import { logError } from '@/utils/logger.util';

jest.mock('node-cron', () => ({ __esModule: true, default: { schedule: jest.fn() } }));
jest.mock('@/services/payment-email.service', () => ({ __esModule: true, default: { processPending: jest.fn().mockResolvedValue(undefined) } }));
jest.mock('@/services/admin-event-email.service', () => ({ __esModule: true, default: { processPending: jest.fn().mockResolvedValue(undefined) } }));
jest.mock('@/utils/logger.util', () => ({ logInfo: jest.fn(), logError: jest.fn() }));

afterEach(() => { jest.restoreAllMocks(); jest.clearAllMocks(); });

function registerLotJob() {
  startCronJobs();
  const calls = jest.mocked(cron.schedule).mock.calls;
  const [expression, callback, options] = calls[calls.length - 1];
  expect(expression).toBe('* * * * *');
  expect(options).toEqual({ timezone: 'UTC' });
  return callback as () => Promise<void>;
}

test('registers the lot reconciliation every minute without running it at registration', async () => {
  const reconcile = jest.spyOn(lotService, 'reconcilePendingLots').mockResolvedValue(undefined);
  const callback = registerLotJob();
  expect(reconcile).not.toHaveBeenCalled();
  await callback();
  expect(reconcile).toHaveBeenCalledTimes(1);
});

test('isolates and logs a lot reconciliation error without rejecting the scheduled callback', async () => {
  const error = new Error('Test reconciliation unavailable');
  jest.spyOn(lotService, 'reconcilePendingLots').mockRejectedValue(error);
  const callback = registerLotJob();
  await expect(callback()).resolves.toBeUndefined();
  expect(logError).toHaveBeenCalledWith('Juna payout lot reconciliation failed', error);
});
