import jwt from 'jsonwebtoken';
import { env } from '@/config/env';

// Même secret que le reste du backend, mais jamais les fonctions partagées
// generateAccessToken/verifyAccessToken : celles-ci ne posent pas de claim
// `audience`. Un token Juna Eats (signé avec la même clé, sans ce claim) doit
// être rejeté ici, et un token QResto doit être rejeté par l'auth Juna Eats.
const QRESTO_AUDIENCE = 'qresto';

export interface QrestoJwtPayload {
  staffId: string;
  restaurantId: string;
  email: string;
  role: string;
}

export function generateQrestoAccessToken(payload: QrestoJwtPayload): string {
  return jwt.sign(payload, env.jwtAccessSecret, {
    expiresIn: env.jwtAccessExpiry,
    audience: QRESTO_AUDIENCE,
  } as jwt.SignOptions);
}

export function verifyQrestoAccessToken(token: string): QrestoJwtPayload {
  try {
    return jwt.verify(token, env.jwtAccessSecret, {
      audience: QRESTO_AUDIENCE,
    }) as unknown as QrestoJwtPayload;
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) throw new Error('TOKEN_EXPIRED');
    // Couvre aussi JsonWebTokenError: jwt audience invalid (token Juna Eats réutilisé ici).
    throw new Error('INVALID_TOKEN');
  }
}
