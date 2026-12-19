import { Request, Response, NextFunction } from 'express';
import { ZodError, ZodSchema } from 'zod';
import { QrestoValidationError } from '../utils/http.util';

// Produit la forme { message, fieldErrors } attendue par le contrat QResto
// (docs/api-routes.md §1), distincte du format générique du reste de l'API.
function toFieldErrors(error: ZodError): Record<string, string> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join('.') || '_';
    if (!fieldErrors[key]) fieldErrors[key] = issue.message;
  }
  return fieldErrors;
}

function firstMessage(error: ZodError): string {
  return error.issues[0]?.message ?? 'Erreur de validation';
}

export const validateQrestoBody = (schema: ZodSchema) => {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      next(new QrestoValidationError(firstMessage(result.error), toFieldErrors(result.error)));
      return;
    }
    req.body = result.data;
    next();
  };
};

export const validateQrestoQuery = (schema: ZodSchema) => {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.query);
    if (!result.success) {
      next(new QrestoValidationError(firstMessage(result.error), toFieldErrors(result.error)));
      return;
    }
    req.query = result.data as typeof req.query;
    next();
  };
};

export const validateQrestoParams = (schema: ZodSchema) => {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.params);
    if (!result.success) {
      next(new QrestoValidationError(firstMessage(result.error), toFieldErrors(result.error)));
      return;
    }
    req.params = result.data as typeof req.params;
    next();
  };
};
