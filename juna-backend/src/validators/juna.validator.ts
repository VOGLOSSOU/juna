import { z } from 'zod';

const mealTypeEnum = z.enum(['LUNCH', 'DINNER']);

// --- Offres (admin) ---

export const createJunaOfferSchema = z
  .object({
    name: z.string().trim().min(2, 'Minimum 2 caractères').max(100),
    price: z.number().int().max(2147483647).positive('Le prix doit être un entier positif'),
    mealsIncluded: z.number().int().max(2147483647).positive('Au moins 1 plat'),
    mealType: mealTypeEnum,
    validityDays: z.number().int().max(2147483647).positive('Durée de validité invalide'),
    bonusMeals: z.number().int().max(2147483647).min(0).default(0),
    promoLabel: z.string().trim().max(120).optional(),
    isActive: z.boolean().default(false),
  })
  .strict();
export type CreateJunaOfferDTO = z.infer<typeof createJunaOfferSchema>;

export const updateJunaOfferSchema = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    price: z.number().int().max(2147483647).positive().optional(),
    mealsIncluded: z.number().int().max(2147483647).positive().optional(),
    mealType: mealTypeEnum.optional(),
    validityDays: z.number().int().max(2147483647).positive().optional(),
    bonusMeals: z.number().int().max(2147483647).min(0).optional(),
    promoLabel: z.string().trim().max(120).optional().nullable(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, { message: 'Aucune donnée à mettre à jour' });
export type UpdateJunaOfferDTO = z.infer<typeof updateJunaOfferSchema>;

export const junaOfferIdParamSchema = z.object({
  id: z.string().uuid('ID d\'offre invalide'),
});

export const addJunaOfferItemSchema = z
  .object({
    mealId: z.string().uuid('ID de plat invalide'),
  })
  .strict();
export type AddJunaOfferItemDTO = z.infer<typeof addJunaOfferItemSchema>;

export const junaOfferItemParamSchema = z.object({
  id: z.string().uuid('ID d\'offre invalide'),
  mealId: z.string().uuid('ID de plat invalide'),
});

export const junaOfferListQuerySchema = z
  .object({
    // Les clients ne voient que les offres publiées ; l'admin peut voir aussi
    // les offres désactivées pour les réactiver/éditer.
    includeInactive: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
  })
  .strict();

// --- Achat d'un pass (client) ---

export const purchaseJunaOfferSchema = z
  .object({
    // Jeton d'idempotence généré côté client : une reprise après réponse
    // perdue renvoie le même checkout plutôt que d'en créer un second.
    clientRequestId: z.string().uuid('Jeton de requête invalide'),
    phoneNumber: z.string().min(8).max(20),
    provider: z.string().min(1),
  })
  .strict();
export type PurchaseJunaOfferDTO = z.infer<typeof purchaseJunaOfferSchema>;

export const junaCheckoutIdParamSchema = z.object({
  checkoutId: z.string().uuid('ID de paiement invalide'),
});

export const junaPurchaseIdParamSchema = z.object({
  id: z.string().uuid('ID de pass invalide'),
});

// --- Commande Juna (étend /orders) ---

export const createJunaOrderSchema = z
  .object({
    clientRequestId: z.string().uuid('Jeton de requête invalide'),
    quantity: z.number().int().min(1).max(2147483647).default(1),
    junaPurchaseId: z.string().uuid('ID de pass invalide'),
    mealId: z.string().uuid('ID de plat invalide'),
    deliveryMethod: z.enum(['DELIVERY', 'PICKUP']),
    deliveryAddress: z.string().trim().max(300).optional(),
    deliveryCity: z.string().trim().max(120).optional(),
    pickupLocation: z.string().trim().max(300).optional(),
  })
  .strict();
export type CreateJunaOrderDTO = z.infer<typeof createJunaOrderSchema>;

export const cancelJunaOrderSchema = z
  .object({
    reason: z.string().trim().max(300).optional(),
  })
  .strict();

export const refuseJunaOrderSchema = z
  .object({
    reason: z.string().trim().max(300).optional(),
  })
  .strict();
export type RefuseJunaOrderDTO = z.infer<typeof refuseJunaOrderSchema>;

export const junaOrderIdParamSchema = z.object({
  id: z.string().uuid('ID de commande invalide'),
});

// --- Lots de versement Juna (admin) ---

export const createJunaPayoutLotSchema = z
  .object({
    providerId: z.string().uuid('ID de prestataire invalide'),
  })
  .strict();

export const junaPayoutLotIdParamSchema = z.object({
  id: z.string().uuid('ID de lot invalide'),
});

export const junaPayoutLotProviderParamSchema = z.object({
  providerId: z.string().uuid('ID de prestataire invalide'),
});

export const junaPayoutLotListQuerySchema = z
  .object({
    providerId: z.string().uuid('ID de prestataire invalide').optional(),
    page: z.coerce.number().int().min(1).max(21474836).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

// Pagination pour GET /juna/payout-lots/me (prestataire) — jamais de
// providerId ici : toujours dérivé de req.user, jamais fourni par l'appelant.
export const junaPayoutLotMyQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(21474836).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export const confirmManualJunaPayoutLotSchema = z
  .object({
    amount: z.number().int().max(2147483647).positive().optional(),
    // Justificatif obligatoire pour un règlement hors plateforme (jamais un appel FeexPay).
    reference: z.string().trim().min(1).max(200),
    note: z.string().trim().max(500).optional(),
  })
  .strict();
export type ConfirmManualJunaPayoutLotDTO = z.infer<typeof confirmManualJunaPayoutLotSchema>;

export type CreateJunaPayoutLotDTO = z.infer<typeof createJunaPayoutLotSchema>;

// --- Vue support/admin (lecture seule) ---

export const junaAdminOrderListQuerySchema = z
  .object({
    status: z.enum(['PENDING', 'CONFIRMED', 'ACTIVE', 'ACCEPTED', 'COMPLETED', 'CANCELLED']).optional(),
    providerId: z.string().uuid('ID de prestataire invalide').optional(),
    search: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(1).max(21474836).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export const junaAdminPurchaseListQuerySchema = z
  .object({
    userId: z.string().uuid('ID de client invalide').optional(),
    search: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(1).max(21474836).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();
