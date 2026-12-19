import { z } from 'zod';

export const qrestoLoginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Email invalide'),
  password: z.string().min(1, 'Mot de passe requis'),
});
export type QrestoLoginDTO = z.infer<typeof qrestoLoginSchema>;

export const qrestoRegisterSchema = z.object({
  restaurantName: z.string().trim().min(2, 'Le nom du restaurant est requis'),
  adminName: z.string().trim().min(2, 'Minimum 2 caractères'),
  email: z.string().trim().toLowerCase().email('Email invalide'),
  password: z.string().min(6, 'Minimum 6 caractères'),
});
export type QrestoRegisterDTO = z.infer<typeof qrestoRegisterSchema>;
