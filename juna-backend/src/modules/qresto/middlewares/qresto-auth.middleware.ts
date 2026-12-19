import { Request, Response, NextFunction } from 'express';
import prisma from '@/config/database';
import { verifyQrestoAccessToken } from '../utils/qresto-jwt.util';
import { UnauthorizedError, ForbiddenError } from '@/utils/errors.util';
import { QrestoStaffRole } from '@prisma/client';

export interface QrestoAuthUser {
  id: string;
  restaurantId: string;
  restaurantSlug: string;
  email: string;
  role: QrestoStaffRole;
}

// Vérifie le token QResto (audience dédiée, voir qresto-jwt.util.ts), recharge
// le compte en base (jamais confiance au payload seul) et s'assure qu'il
// appartient bien au restaurant ciblé par :slug — un token valide d'un autre
// restaurant ne doit jamais donner accès ici.
export const qrestoAuthenticate = async (
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedError('Token manquant');
    }
    const token = authHeader.slice('Bearer '.length);

    let payload;
    try {
      payload = verifyQrestoAccessToken(token);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'INVALID_TOKEN';
      throw new UnauthorizedError(message === 'TOKEN_EXPIRED' ? 'Token expiré' : 'Token invalide');
    }

    const staff = await prisma.qrestoStaffAccount.findUnique({
      where: { id: payload.staffId },
      include: { restaurant: { select: { id: true, slug: true } } },
    });
    if (!staff) throw new UnauthorizedError('Compte introuvable');
    if (!staff.active) throw new ForbiddenError('Ce compte est désactivé. Contactez le gérant.');

    const slug = req.params.slug;
    if (slug && staff.restaurant.slug !== slug) {
      throw new ForbiddenError('Ce compte n\'appartient pas à ce restaurant.');
    }

    (req as Request & { qrestoStaff: QrestoAuthUser }).qrestoStaff = {
      id: staff.id,
      restaurantId: staff.restaurantId,
      restaurantSlug: staff.restaurant.slug,
      email: staff.email,
      role: staff.role,
    };
    next();
  } catch (error) {
    next(error);
  }
};

export const requireQrestoRole = (...roles: QrestoStaffRole[]) => {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const staff = (req as Request & { qrestoStaff?: QrestoAuthUser }).qrestoStaff;
    if (!staff) {
      next(new UnauthorizedError('Non authentifié'));
      return;
    }
    if (!roles.includes(staff.role)) {
      next(new ForbiddenError('Permissions insuffisantes'));
      return;
    }
    next();
  };
};
