import { z } from 'zod';
import { slugParamSchema, tableNumberParamSchema } from './common.validator';

export { tableNumberParamSchema };
export const sessionIdParamSchema = slugParamSchema.extend({
  sessionId: z.string().uuid('ID de session invalide'),
});

export const feexPayPaymentSchema = z.object({
  sessionId: z.string().uuid('ID de session invalide').optional(),
  operator: z.enum(['mtn_momo', 'moov_money', 'celtiis_cash']),
  phoneNumber: z
    .string()
    .regex(/^\+229\d{10}$/, 'Numéro béninois invalide (+229 suivi de 10 chiffres)'),
  tipFcfa: z.number().int().min(0).default(0),
});
export type FeexPayPaymentDTO = z.infer<typeof feexPayPaymentSchema>;

export const counterPaymentSchema = z.object({
  method: z.enum(['cash', 'tpe']),
  tipFcfa: z.number().int().min(0).default(0),
});
export type CounterPaymentDTO = z.infer<typeof counterPaymentSchema>;

export const dailyPaymentsQuerySchema = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date attendue au format YYYY-MM-DD')
    .optional(),
});

// Le webhook FeexPay est un point d'entrée unique, partagé avec Juna Eats.
// Sa validation (feexPayWebhookSchema) reste celle déjà en place dans
// src/validators/payment.validator.ts — jamais dupliquée ici.
