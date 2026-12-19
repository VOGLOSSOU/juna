import { Request, Response } from 'express';
import orderService from '../services/order.service';
import { QrestoAuthUser } from '../middlewares/qresto-auth.middleware';

export class QrestoOrderController {
  async getActiveOrders(req: Request, res: Response) {
    const orders = await orderService.getActiveOrders(req.params.slug);
    res.status(200).json(orders);
  }

  async getOrdersForTable(req: Request, res: Response) {
    const orders = await orderService.getOrdersForTable(req.params.slug, Number(req.params.tableNumber));
    res.status(200).json(orders);
  }

  async getOrdersForOpenSessions(req: Request, res: Response) {
    const orders = await orderService.getOrdersForOpenSessions(req.params.slug);
    res.status(200).json(orders);
  }

  async createOrder(req: Request, res: Response) {
    const order = await orderService.createOrder(req.params.slug, Number(req.params.tableNumber), req.body);
    res.status(201).json(order);
  }

  async updateOrderStatus(req: Request, res: Response) {
    const staff = (req as Request & { qrestoStaff: QrestoAuthUser }).qrestoStaff;
    const order = await orderService.updateOrderStatus(req.params.slug, req.params.orderId, req.body.status, staff.role);
    res.status(200).json(order);
  }

  async cancelOrder(req: Request, res: Response) {
    const order = await orderService.cancelOrder(req.params.slug, req.params.orderId, req.body?.reason);
    res.status(200).json(order);
  }
}

export default new QrestoOrderController();
