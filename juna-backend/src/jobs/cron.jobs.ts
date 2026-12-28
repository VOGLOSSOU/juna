import junaEventService from '@/services/juna-event.service';
import cron from 'node-cron';
import prisma from '@/config/database';
import emailVerificationCodeRepository from '@/repositories/emailVerificationCode.repository';
import { logInfo, logError } from '@/utils/logger.util';
import paymentService from '@/services/payment.service';
import paymentEmailService from '@/services/payment-email.service';
import payoutService from '@/services/payout.service';
import adminEventEmailService from '@/services/admin-event-email.service';
import qrestoPaymentService from '@/modules/qresto/services/payment.service';
import junaPurchaseService from '@/services/juna-purchase.service';
import junaOrderService from '@/services/juna-order.service';
import junaPayoutLotService from '@/services/juna-payout-lot.service';
import bonPlanPurchaseService from '@/services/bon-plan-purchase.service';
import bonPlanPayoutService from '@/services/bon-plan-payout.service';

/**
 * Job cron pour nettoyer les abonnements actifs expirés
 * S'exécute tous les jours à 2h du matin
 */
export const cleanupExpiredSubscriptions = () => {
  cron.schedule('0 2 * * *', async () => {
    try {
      logInfo('Starting cleanup of expired active subscriptions...');

      const expired = await prisma.activeSubscription.findMany({
        where: { endsAt: { lt: new Date() } },
        select: { id: true, orderId: true },
      });

      if (expired.length === 0) {
        logInfo('No expired subscriptions to clean up');
        return;
      }

      const orderIds = expired.map((s) => s.orderId);
      const activeSubIds = expired.map((s) => s.id);

      await prisma.$transaction([
        prisma.order.updateMany({
          where: { id: { in: orderIds }, status: 'ACTIVE' },
          data: { status: 'COMPLETED', completedAt: new Date() },
        }),
        prisma.activeSubscription.deleteMany({
          where: { id: { in: activeSubIds } },
        }),
      ]);

      logInfo(`Cleaned up ${expired.length} expired active subscriptions, orders marked COMPLETED`);
    } catch (error) {
      logError('Error during cleanup of expired subscriptions', error);
    }
  }, {
    timezone: 'UTC',
  });
};

/**
 * Job cron pour nettoyer les codes OTP expirés
 * S'exécute toutes les heures
 */
export const cleanupExpiredOtpCodes = () => {
  cron.schedule('0 * * * *', async () => {
    try {
      await emailVerificationCodeRepository.deleteExpired();
    } catch (error) {
      logError('Error during cleanup of expired OTP codes', error);
    }
  }, { timezone: 'UTC' });
};

/**
 * Démarrer tous les jobs cron
 */
export const startCronJobs = () => {
  logInfo('Starting cron jobs...');
  cleanupExpiredSubscriptions();
  cleanupExpiredOtpCodes();
  const sendPaymentEmails = async () => {
    try {
      await Promise.all([paymentEmailService.processPending(), adminEventEmailService.processPending(), junaEventService.processPending()]);
    } catch (error) {
      logError('Payment email delivery failed', error);
    }
  };
  // Also catches up successful payments made before this feature was deployed.
  void sendPaymentEmails();
  cron.schedule('*/15 * * * *', sendPaymentEmails, { timezone: 'UTC' });
  cron.schedule('* * * * *', async () => {
    try {
      await paymentService.reconcilePendingPayments();
    } catch (error) {
      logError('Payment reconciliation failed', error);
    }
  }, { timezone: 'UTC' });
  cron.schedule('* * * * *', async () => {
    try {
      await payoutService.reconcilePendingPayouts();
    } catch (error) {
      logError('Payout reconciliation failed', error);
    }
  }, { timezone: 'UTC' });
  cron.schedule('* * * * *', async () => {
    try {
      await qrestoPaymentService.reconcilePendingAttempts();
    } catch (error) {
      logError('QResto payment reconciliation failed', error);
    }
  }, { timezone: 'UTC' });
  cron.schedule('* * * * *', async () => {
    try {
      await junaPurchaseService.reconcilePendingPurchases();
    } catch (error) {
      logError('Juna purchase reconciliation failed', error);
    }
  }, { timezone: 'UTC' });
  cron.schedule('* * * * *', async () => {
    try {
      await junaOrderService.autoConfirmDue();
    } catch (error) {
      logError('Juna order auto-confirmation failed', error);
    }
  }, { timezone: 'UTC' });
  cron.schedule('* * * * *', async () => {
    try {
      await bonPlanPurchaseService.reconcilePendingPurchases();
    } catch (error) {
      logError('Bon plan purchase reconciliation failed', error);
    }
  }, { timezone: 'UTC' });
  // No auto-confirm cron here: no automatic reception for Bons plans in V1
  // (see docs/les-bons-plans.md §12, explicitly deferred by the founder).
  cron.schedule('* * * * *', async () => {
    try {
      await bonPlanPayoutService.reconcilePendingLots();
    } catch (error) {
      logError('Bon plan payout lot reconciliation failed', error);
    }
  }, { timezone: 'UTC' });
  // Resume only lots explicitly authorized by an admin. This does not
  // constitute a daily automatic payout or create new lots.
  cron.schedule('* * * * *', async () => {
    try {
      await junaPayoutLotService.reconcilePendingLots();
    } catch (error) {
      logError('Juna payout lot reconciliation failed', error);
    }
  }, { timezone: 'UTC' });
  logInfo('Cron jobs started successfully');
};
