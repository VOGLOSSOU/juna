import { z } from 'zod';
import { slugParamSchema } from './common.validator';

export const categoryIdParamSchema = slugParamSchema.extend({
  categoryId: z.string().uuid('ID de catégorie invalide'),
});
export const dishIdParamSchema = slugParamSchema.extend({
  dishId: z.string().uuid('ID de plat invalide'),
});

export const createCategorySchema = z.object({
  name: z.string().trim().min(1, 'Le nom est requis'),
});
export type CreateCategoryDTO = z.infer<typeof createCategorySchema>;

export const updateCategorySchema = z
  .object({
    name: z.string().trim().min(1, 'Le nom ne peut pas être vide').optional(),
    position: z.number().int().positive().optional(),
  })
  .refine((d) => d.name !== undefined || d.position !== undefined, {
    message: 'Aucune donnée à mettre à jour',
  });
export type UpdateCategoryDTO = z.infer<typeof updateCategorySchema>;

export const createDishSchema = z.object({
  categoryId: z.string().uuid('categoryId invalide'),
  name: z.string().trim().min(1, 'Le nom est requis'),
  description: z.string().trim().min(1, 'La description est requise'),
  priceFcfa: z.number().int().positive('Le prix doit être un entier positif'),
  imageUrl: z.string().trim().min(1, "L'image est requise"),
  available: z.boolean().optional(),
});
export type CreateDishDTO = z.infer<typeof createDishSchema>;

export const updateDishSchema = z.object({
  categoryId: z.string().uuid().optional(),
  name: z.string().trim().min(1).optional(),
  description: z.string().trim().min(1).optional(),
  priceFcfa: z.number().int().positive().optional(),
  imageUrl: z.string().trim().min(1).optional(),
  available: z.boolean().optional(),
});
export type UpdateDishDTO = z.infer<typeof updateDishSchema>;

export const toggleDishAvailabilitySchema = z.object({ available: z.boolean().optional() });
