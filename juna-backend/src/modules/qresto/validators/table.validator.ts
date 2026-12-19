import { z } from 'zod';
import { slugParamSchema } from './common.validator';

export const tableIdParamSchema = slugParamSchema.extend({
  tableId: z.string().uuid('ID de table invalide'),
});

export const createTableSchema = z.object({
  tableNumber: z.number().int().min(1).max(999),
});
export type CreateTableDTO = z.infer<typeof createTableSchema>;

export const updateTableNumberSchema = z.object({
  tableNumber: z.number().int().min(1).max(999),
});
export type UpdateTableNumberDTO = z.infer<typeof updateTableNumberSchema>;
