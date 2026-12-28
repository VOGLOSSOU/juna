import { Request, Response, NextFunction } from 'express';
import paymentService from '@/services/payment.service';
import qrestoPaymentService from '@/modules/qresto/services/payment.service';
import junaPurchaseService from '@/services/juna-purchase.service';
import bonPlanPurchaseService from '@/services/bon-plan-purchase.service';
import { AppError, UnauthorizedError } from '@/utils/errors.util';
import { feexPayWebhookSchema, initiateDepositSchema } from '@/validators/payment.validator';

export class PaymentController {
  // Point d'entrée FeexPay unique, partagé entre abonnements Juna Eats,
  // QResto, l'achat d'un pass Juna et les Bons plans (même compte marchand).
  // Chaque bascule n'a lieu que sur un "référence inconnue" EXPLICITE du
  // domaine précédent, jamais sur une autre erreur (jamais de double
  // traitement, jamais de bascule sur une erreur ambiguë).
  async webhook(req: Request, res: Response, next: NextFunction) {
    try {
      const payload = feexPayWebhookSchema.parse(req.body);
      try {
        const result = await paymentService.handleWebhook(payload);
        res.status(200).json({ success: true, data: result });
      } catch (err) {
        if (err instanceof AppError && err.code === 'PAYMENT_ATTEMPT_NOT_FOUND') {
          try {
            const result = await qrestoPaymentService.handleWebhook(payload);
            res.status(200).json({ success: true, data: result });
          } catch (qrestoErr) {
            if (qrestoErr instanceof AppError && qrestoErr.code === 'QRESTO_PAYMENT_ATTEMPT_NOT_FOUND') {
              try {
                const result = await junaPurchaseService.handleWebhook(payload);
                res.status(200).json({ success: true, data: result });
              } catch (junaErr) {
                if (junaErr instanceof AppError && junaErr.code === 'JUNA_PAYMENT_ATTEMPT_NOT_FOUND') {
                  const result = await bonPlanPurchaseService.handleWebhook(payload);
                  res.status(200).json({ success: true, data: result });
                  return;
                }
                throw junaErr;
              }
              return;
            }
            throw qrestoErr;
          }
          return;
        }
        throw err;
      }
    } catch (err) {
      next(err);
    }
  }

  async initiateDeposit(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const userId = req.user.id;
      const { orderId, phoneNumber, provider } = initiateDepositSchema.parse(req.body);

      const result = await paymentService.initiateDeposit(userId, {
        orderId,
        phoneNumber,
        provider,
      });

      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (err) {
      next(err);
    }
  }

  async getStatus(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new UnauthorizedError();
      const userId = req.user.id;
      const { id } = req.params;

      const payment = await paymentService.getStatus(id, userId);

      res.status(200).json({
        success: true,
        data: payment,
      });
    } catch (err) {
      next(err);
    }
  }
}

export default new PaymentController();
