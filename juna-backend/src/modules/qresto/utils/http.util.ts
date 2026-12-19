import { Request, Response, NextFunction, RequestHandler } from 'express';
import { Prisma } from '@prisma/client';
import { AppError } from '@/utils/errors.util';
import { logError } from '@/utils/logger.util';
import { env } from '@/config/env';

// Contrat de réponse QResto (docs/api-routes.md, §1) : le front lit le corps
// JSON tel quel (res.json(resource) côté succès, { message, code, fieldErrors }
// côté erreur) — jamais l'enveloppe { success, data, error } du reste de l'API
// Juna Eats. Ce module reste donc volontairement indépendant de response.util.ts.

export class QrestoValidationError extends AppError {
  constructor(message: string, public readonly fieldErrors?: Record<string, string>) {
    super(message, 422, 'VALIDATION_ERROR');
  }
}

// Express 4 n'attend pas les middlewares/handlers async : toute rejection doit
// être explicitement transmise à next() pour atteindre qrestoErrorHandler.
export const handled =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<void>): RequestHandler =>
  (req, res, next) => {
    void fn(req, res, next).catch(next);
  };

export const qrestoErrorHandler = (
  err: Error | AppError,
  _req: Request,
  res: Response,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _next: NextFunction
): void => {
  logError(err.message, err);

  if (err instanceof QrestoValidationError) {
    res.status(err.statusCode).json({
      message: err.message,
      code: err.code,
      ...(err.fieldErrors ? { fieldErrors: err.fieldErrors } : {}),
    });
    return;
  }

  if (err instanceof AppError) {
    res.status(err.statusCode).json({ message: err.message, code: err.code });
    return;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      res.status(409).json({ message: 'Cette ressource existe déjà.', code: 'CONFLICT' });
      return;
    }
    if (err.code === 'P2025') {
      res.status(404).json({ message: 'Ressource introuvable.', code: 'NOT_FOUND' });
      return;
    }
    res.status(400).json({ message: 'Erreur de base de données.', code: 'DATABASE_ERROR' });
    return;
  }

  res.status(500).json({
    message: env.nodeEnv === 'development' ? err.message : 'Erreur serveur interne.',
    code: 'INTERNAL_SERVER_ERROR',
  });
};
