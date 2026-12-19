import { Request, Response } from 'express';
import paymentService from '../services/payment.service';

export class QrestoPaymentController {
  async getSessionPaymentStatus(req: Request, res: Response) {
    res.status(200).json(await paymentService.getSessionPaymentStatus(req.params.slug, req.params.sessionId));
  }
  async payWithFeexPay(req: Request, res: Response) {
    const result = await paymentService.payWithFeexPay(req.params.slug, Number(req.params.tableNumber), req.body);
    res.status(200).json(result);
  }

  async markPaidAtCounter(req: Request, res: Response) {
    const result = await paymentService.markPaidAtCounter(req.params.slug, Number(req.params.tableNumber), req.body);
    res.status(201).json(result);
  }

  async getDailyPayments(req: Request, res: Response) {
    const payments = await paymentService.getDailyPayments(req.params.slug, req.query.date as string | undefined);
    res.status(200).json(payments);
  }

  async getReceiptForSession(req: Request, res: Response) {
    const receipt = await paymentService.getReceiptForSession(req.params.slug, req.params.sessionId);
    res.status(200).json(receipt);
  }
}

export default new QrestoPaymentController();
