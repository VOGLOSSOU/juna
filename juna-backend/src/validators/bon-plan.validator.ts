import { z } from 'zod';

// Plafonds techniques explicitement laissés au backend (voir
// docs/les-bons-plans.md §2.2/§12 : "plafonds à fixer et documenter").
export const BON_PLAN_MAX_LINES = 20;
export const BON_PLAN_MAX_LINE_QUANTITY = 10;

const bonPlanLineSchema = z
  .object({
    role: z.enum(['MAIN', 'ADDON']),
    mealId: z.string().uuid('ID de plat invalide'),
    // Fournie seulement si le plat propose des variantes (MealPriceType.MULTIPLE).
    pricingId: z.string().uuid('ID de variante invalide').optional(),
    // Fournie seulement si le plat propose un montant libre encadré (MealPriceType.RANGE).
    freeAmount: z.number().int().max(2147483647).positive().optional(),
    quantity: z.number().int().min(1).max(BON_PLAN_MAX_LINE_QUANTITY).default(1),
  })
  .strict();

const bonPlanCompositionShape = z.object({
  providerId: z.string().uuid('ID de prestataire invalide'),
  lines: z
    .array(bonPlanLineSchema)
    .min(1, 'Ajoutez au moins le plat principal')
    .max(BON_PLAN_MAX_LINES, 'Trop de lignes dans cette commande'),
  deliveryMethod: z.enum(['DELIVERY', 'PICKUP']),
  deliveryAddress: z.string().trim().min(1).max(300).optional(),
  deliveryCity: z.string().trim().min(1).max(120).optional(),
  pickupLocation: z.string().trim().min(1).max(300).optional(),
  note: z.string().trim().max(500).optional(),
});

// Une commande vise un seul plat principal (§2.1/§2.2) : jamais zéro, jamais
// plus d'un — un deuxième plat principal en ajout n'est pas confirmé (§5).
function refineComposition(
  data: z.infer<typeof bonPlanCompositionShape>,
  ctx: z.RefinementCtx
) {
  const mains = data.lines.filter((line) => line.role === 'MAIN');
  if (mains.length !== 1) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Exactement un plat principal est requis par commande.',
      path: ['lines'],
    });
  }
  if (data.deliveryMethod === 'DELIVERY' && !data.deliveryAddress) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Adresse de livraison requise.',
      path: ['deliveryAddress'],
    });
  }
}

// Public item-only preview: no address, reception mode, note or payment data.
// The authenticated quote and checkout below keep their strict reception rules.
export const previewBonPlanSchema = bonPlanCompositionShape
  .pick({ providerId: true, lines: true })
  .strict()
  .superRefine((data, ctx) => {
    if (data.lines.filter(line => line.role === 'MAIN').length !== 1) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Exactement un plat principal est requis.', path: ['lines'] });
    }
  });
export type BonPlanPreviewDTO = z.infer<typeof previewBonPlanSchema>;

export const quoteBonPlanSchema = bonPlanCompositionShape.strict().superRefine(refineComposition);
export type BonPlanCompositionDTO = z.infer<typeof quoteBonPlanSchema>;

export const createBonPlanCheckoutSchema = bonPlanCompositionShape
  .extend({
    // Jeton d'idempotence généré côté client — une reprise après réponse
    // perdue renvoie le même checkout plutôt que d'en créer un second.
    clientRequestId: z.string().uuid('Jeton de requête invalide'),
    phoneNumber: z.string().min(8).max(20),
    provider: z.string().min(1),
    // Montant du dernier devis affiché au client (§6) : le paiement ne peut
    // jamais débiter un montant que le client n'a pas explicitement vu et
    // confirmé, même si le prix catalogue a changé entre les deux appels.
    expectedTotalAmount: z.number().int().max(2147483647).positive(),
  })
  .strict()
  .superRefine(refineComposition);
export type CreateBonPlanCheckoutDTO = z.infer<typeof createBonPlanCheckoutSchema>;

export const bonPlanCatalogueQuerySchema = z
  .object({
    cityId: z.string().uuid('ID de ville invalide').optional(),
    search: z.string().trim().max(100).optional(),
    sort: z.enum(['recent', 'oldest', 'price_asc', 'price_desc']).optional(),
    deliveryMethod: z.enum(['DELIVERY', 'PICKUP']).optional(),
    view: z.enum(['meals']).optional(),
    page: z.coerce.number().int().min(1).max(21474836).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export type BonPlanCatalogueQueryDTO = z.infer<typeof bonPlanCatalogueQuerySchema>;

export const bonPlanMealIdParamSchema = z.object({
  mealId: z.string().uuid('ID de plat invalide'),
});

export const bonPlanCheckoutIdParamSchema = z.object({
  checkoutId: z.string().uuid('ID de paiement invalide'),
});

export const bonPlanOrderIdParamSchema = z.object({
  id: z.string().uuid('ID de commande invalide'),
});

export const refuseBonPlanOrderSchema = z
  .object({
    reason: z.string().trim().max(300).optional(),
  })
  .strict();
export type RefuseBonPlanOrderDTO = z.infer<typeof refuseBonPlanOrderSchema>;

export const bonPlanProviderIdParamSchema = z.object({
  providerId: z.string().uuid('ID de prestataire invalide'),
});

export const bonPlanOrderListQuerySchema = z
  .object({
    providerId: z.string().uuid('ID de prestataire invalide').optional(),
    status: z
      .enum(['PAID', 'ACCEPTED', 'REFUSED', 'COMPLETED', 'REFUND_PENDING', 'REFUNDED'])
      .optional(),
    search: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(1).max(21474836).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

// --- Réclamations Bons plans (table SupportTicket partagée, voir §8) ---

export const createBonPlanTicketSchema = z
  .object({
    category: z.enum(['PAYMENT', 'DELIVERY', 'QUALITY', 'TECHNICAL', 'ACCOUNT', 'OTHER']),
    subject: z.string().trim().min(3).max(150),
    description: z.string().trim().min(3).max(4000),
  })
  .strict();
export type CreateBonPlanTicketDTO = z.infer<typeof createBonPlanTicketSchema>;

export const bonPlanTicketListQuerySchema = z
  .object({
    orderId: z.string().uuid('ID de commande invalide').optional(),
    status: z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED', 'ESCALATED']).optional(),
    page: z.coerce.number().int().min(1).max(21474836).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export const resolveBonPlanTicketSchema = z
  .object({
    status: z.enum(['IN_PROGRESS', 'RESOLVED', 'CLOSED', 'ESCALATED']),
    resolutionNote: z.string().trim().min(3).max(2000).optional(),
  })
  .strict();
export type ResolveBonPlanTicketDTO = z.infer<typeof resolveBonPlanTicketSchema>;

// --- Remboursements (admin, voir §9) ---

export const bonPlanRefundIdParamSchema = z.object({
  id: z.string().uuid('ID de remboursement invalide'),
});

export const bonPlanRefundListQuerySchema = z
  .object({
    status: z.enum(['OPEN', 'CONFIRMED']).optional(),
    page: z.coerce.number().int().min(1).max(21474836).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export const openBonPlanRefundSchema = z
  .object({
    reason: z.string().trim().min(3).max(500),
  })
  .strict();
export type OpenBonPlanRefundDTO = z.infer<typeof openBonPlanRefundSchema>;

export const confirmBonPlanRefundSchema = z
  .object({
    amount: z.number().int().max(2147483647).positive().optional(),
    reference: z.string().trim().min(1).max(200),
  })
  .strict();
export type ConfirmBonPlanRefundDTO = z.infer<typeof confirmBonPlanRefundSchema>;

// --- Lots de versement Bons plans (admin, voir §8/§9) ---

export const createBonPlanPayoutLotSchema = z
  .object({
    providerId: z.string().uuid('ID de prestataire invalide'),
  })
  .strict();
export type CreateBonPlanPayoutLotDTO = z.infer<typeof createBonPlanPayoutLotSchema>;

export const bonPlanPayoutLotIdParamSchema = z.object({
  id: z.string().uuid('ID de lot invalide'),
});

export const bonPlanPayoutLotListQuerySchema = z
  .object({
    providerId: z.string().uuid('ID de prestataire invalide').optional(),
    page: z.coerce.number().int().min(1).max(21474836).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export const bonPlanPayoutLotMyQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(21474836).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export const confirmManualBonPlanPayoutLotSchema = z
  .object({
    amount: z.number().int().max(2147483647).positive().optional(),
    reference: z.string().trim().min(1).max(200),
    note: z.string().trim().max(500).optional(),
  })
  .strict();
export type ConfirmManualBonPlanPayoutLotDTO = z.infer<typeof confirmManualBonPlanPayoutLotSchema>;
