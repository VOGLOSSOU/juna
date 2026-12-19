import { z } from 'zod';
import { slugParamSchema, tableNumberParamSchema } from './common.validator';

export const orderIdParamSchema = slugParamSchema.extend({
  orderId: z.string().uuid('ID de commande invalide'),
});
export { tableNumberParamSchema };

// dishName / unitPriceFcfa sont acceptés dans le body pour coller au contrat
// documenté, mais jamais utilisés : toujours relus depuis QrestoDish côté serveur.
const orderItemSchema = z.object({
  dishId: z.string().uuid('dishId invalide'),
  dishName: z.string().optional(),
  unitPriceFcfa: z.number().optional(),
  quantity: z.number().int().min(1, 'La quantité doit être au moins 1'),
});

export const createOrderSchema = z.object({
  items: z.array(orderItemSchema).min(1, 'Votre panier est vide.'),
  kitchenNote: z.string().trim().max(160).optional(),
  // Jeton généré côté client, réutilisé tel quel lors d'une reprise après
  // réponse perdue : permet de retrouver la commande déjà créée au lieu
  // d'en créer une seconde.
  clientRequestId: z.string().uuid().optional(),
});
export type CreateOrderDTO = z.infer<typeof createOrderSchema>;

export const updateOrderStatusSchema = z.object({
  status: z.enum(['pending', 'preparing', 'ready', 'completed', 'cancelled']),
});
export type UpdateOrderStatusDTO = z.infer<typeof updateOrderStatusSchema>;

export const cancelOrderSchema = z.object({
  reason: z.string().trim().max(120).optional(),
});
export type CancelOrderDTO = z.infer<typeof cancelOrderSchema>;
