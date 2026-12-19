import { z } from 'zod';

export const qrestoLoginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Email invalide'),
  password: z.string().min(1, 'Mot de passe requis'),
});
export type QrestoLoginDTO = z.infer<typeof qrestoLoginSchema>;
