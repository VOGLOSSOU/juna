import { z } from 'zod';
import { slugParamSchema } from './common.validator';

export const staffIdParamSchema = slugParamSchema.extend({
  staffId: z.string().uuid('ID de compte invalide'),
});

export const createStaffSchema = z.object({
  name: z.string().trim().min(2, 'Minimum 2 caractères'),
  email: z.string().trim().toLowerCase().email('Email invalide'),
  password: z.string().min(6, 'Minimum 6 caractères'),
  role: z.enum(['kitchen', 'staff']),
});
export type CreateStaffDTO = z.infer<typeof createStaffSchema>;

export const updateStaffSchema = z.object({
  name: z.string().trim().min(2).optional(),
  email: z.string().trim().toLowerCase().email().optional(),
  password: z.string().min(6).optional(),
  role: z.enum(['kitchen', 'staff', 'admin']).optional(),
  active: z.boolean().optional(),
});
export type UpdateStaffDTO = z.infer<typeof updateStaffSchema>;
