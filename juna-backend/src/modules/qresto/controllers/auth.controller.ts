import { Request, Response } from 'express';
import authService from '../services/auth.service';
import { QrestoAuthUser } from '../middlewares/qresto-auth.middleware';

export class QrestoAuthController {
  async login(req: Request, res: Response) {
    const result = await authService.login(req.body);
    res.status(200).json(result);
  }

  async register(req: Request, res: Response) {
    const result = await authService.register(req.body);
    res.status(201).json(result);
  }

  async logout(_req: Request, res: Response) {
    // JWT sans état et sans liste de révocation pour l'instant : rien à faire
    // côté serveur, le client oublie simplement son token.
    res.status(204).send();
  }

  async getSession(req: Request, res: Response) {
    const staff = (req as Request & { qrestoStaff: QrestoAuthUser }).qrestoStaff;
    const session = await authService.getSession(staff.id);
    res.status(200).json({
      user: session.user,
      restaurantSlug: session.restaurantSlug,
      token: req.headers.authorization!.slice('Bearer '.length),
    });
  }
}

export default new QrestoAuthController();
