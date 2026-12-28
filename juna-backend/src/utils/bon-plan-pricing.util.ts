import { Prisma } from '@prisma/client';
import prisma from '@/config/database';
import { ValidationError, NotFoundError } from '@/utils/errors.util';
import type { BonPlanCompositionDTO, BonPlanPreviewDTO } from '@/validators/bon-plan.validator';

// Taux fixe confirmé (§2.4) — arrondi global au franc sur le total, jamais un
// calcul ligne par ligne (§4.3).
export const BON_PLAN_COMMISSION_RATE = 0.05;

// Un deuxième plat principal en ajout n'est pas confirmé (§5) : les ajouts
// restent limités à ces catégories.
const ADDON_CATEGORIES = new Set(['STARTER', 'DESSERT', 'DRINK']);

type PriceMode = 'FIXED' | 'VARIANT' | 'FREE_AMOUNT';

export interface ResolvedBonPlanLine {
  role: 'MAIN' | 'ADDON';
  mealId: string;
  mealNameSnapshot: string;
  priceMode: PriceMode;
  pricingId: string | null;
  pricingLabelSnapshot: string | null;
  unitPrice: number;
  quantity: number;
  includedItemsSnapshot: Prisma.JsonValue | null;
}

export interface ResolvedBonPlanComposition {
  providerId: string;
  deliveryMethod: BonPlanCompositionDTO['deliveryMethod'];
  deliveryAddress: string | null;
  deliveryCity: string | null;
  pickupLocation: string | null;
  note: string | null;
  lines: ResolvedBonPlanLine[];
  totalAmount: number;
  commissionAmount: number;
  netAmount: number;
}

const MEAL_SELECT = {
  id: true,
  providerId: true,
  name: true,
  isActive: true,
  category: true,
  priceType: true,
  price: true,
  priceMin: true,
  priceMax: true,
  includedItems: true,
  pricings: { select: { id: true, label: true, price: true } },
  provider: { select: { id: true, status: true, acceptsDelivery: true, acceptsPickup: true } },
} satisfies Prisma.MealSelect;

type ResolvedMeal = Prisma.MealGetPayload<{ select: typeof MEAL_SELECT }>;

// Un prix catalogue (restaurant) décimal est une donnée invalide, jamais une
// valeur à corriger en silence : l'arrondir changerait le montant réellement
// débité sans que personne ne le sache. On rejette, on ne corrige jamais.
function requirePositiveInteger(value: number, code: string, message: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new ValidationError(message, code);
  }
  return value;
}

function resolveLinePrice(meal: ResolvedMeal, line: BonPlanCompositionDTO['lines'][number]) {
  if (meal.priceType === 'FIXED') {
    if (line.pricingId !== undefined || line.freeAmount !== undefined) {
      throw new ValidationError(
        'Ce plat a un prix fixe : ne fournissez ni variante ni montant.',
        'BON_PLAN_LINE_PRICE_MISMATCH'
      );
    }
    return {
      priceMode: 'FIXED' as const,
      pricingId: null,
      pricingLabelSnapshot: null,
      unitPrice: requirePositiveInteger(
        meal.price,
        'BON_PLAN_MEAL_PRICE_UNDETERMINED',
        'Ce plat doit avoir un prix entier en francs XOF.'
      ),
    };
  }

  if (meal.priceType === 'MULTIPLE') {
    if (line.freeAmount !== undefined) {
      throw new ValidationError('Ce plat propose des variantes, pas un montant libre.', 'BON_PLAN_LINE_PRICE_MISMATCH');
    }
    if (!line.pricingId) {
      throw new ValidationError('Choisissez une variante pour ce plat.', 'BON_PLAN_PRICING_REQUIRED');
    }
    const pricing = meal.pricings.find((p) => p.id === line.pricingId);
    if (!pricing) throw new NotFoundError('Variante de prix introuvable pour ce plat.', 'BON_PLAN_PRICING_NOT_FOUND');
    return {
      priceMode: 'VARIANT' as const,
      pricingId: pricing.id,
      pricingLabelSnapshot: pricing.label,
      unitPrice: requirePositiveInteger(
        pricing.price,
        'BON_PLAN_MEAL_PRICE_UNDETERMINED',
        'Cette variante doit avoir un prix entier en francs XOF.'
      ),
    };
  }

  // RANGE — montant libre encadré, explicitement proposé par le resto (§2.3).
  if (line.pricingId !== undefined) {
    throw new ValidationError('Ce plat propose un montant libre, pas une variante.', 'BON_PLAN_LINE_PRICE_MISMATCH');
  }
  if (line.freeAmount === undefined) {
    throw new ValidationError('Indiquez un montant pour ce plat.', 'BON_PLAN_FREE_AMOUNT_REQUIRED');
  }
  if (meal.priceMin == null || meal.priceMax == null) {
    throw new ValidationError('Ce plat ne propose pas de montant libre pour le moment.', 'BON_PLAN_MEAL_PRICE_UNDETERMINED');
  }
  const min = requirePositiveInteger(
    meal.priceMin,
    'BON_PLAN_MEAL_PRICE_UNDETERMINED',
    'La borne minimale de ce montant libre est invalide.'
  );
  const max = requirePositiveInteger(
    meal.priceMax,
    'BON_PLAN_MEAL_PRICE_UNDETERMINED',
    'La borne maximale de ce montant libre est invalide.'
  );
  // Déjà validé entier par le schéma zod (bonPlanLineSchema) — jamais arrondi ici.
  const amount = line.freeAmount;
  if (!Number.isSafeInteger(amount) || amount < min || amount > max) {
    throw new ValidationError(
      `Le montant doit être un entier compris entre ${min} et ${max} FCFA.`,
      'BON_PLAN_FREE_AMOUNT_OUT_OF_RANGE'
    );
  }
  return { priceMode: 'FREE_AMOUNT' as const, pricingId: null, pricingLabelSnapshot: null, unitPrice: amount };
}

// Revalide et retarife entièrement depuis la base — jamais depuis un devis
// fourni par le client (§6, §5 "Une validation purement visuelle ne suffit
// pas"). Appelée identiquement par le devis et par la réservation du
// checkout : les deux ne peuvent jamais diverger.
async function resolveBonPlanItems(
  data: BonPlanPreviewDTO,
  client: Prisma.TransactionClient | typeof prisma = prisma
) {
  const provider = await client.provider.findUnique({ where: { id: data.providerId } });
  if (!provider) throw new NotFoundError('Restaurant introuvable', 'PROVIDER_NOT_FOUND');
  if (provider.status !== 'APPROVED') {
    throw new ValidationError('Ce restaurant n\'est pas disponible pour le moment.', 'BON_PLAN_PROVIDER_UNAVAILABLE');
  }

  const mealIds = [...new Set(data.lines.map((l) => l.mealId))];
  const meals = await client.meal.findMany({ where: { id: { in: mealIds } }, select: MEAL_SELECT });
  const byId = new Map(meals.map((m) => [m.id, m]));

  const lines: ResolvedBonPlanLine[] = data.lines.map((line) => {
    const meal = byId.get(line.mealId);
    if (!meal) throw new NotFoundError('Plat introuvable', 'MEAL_NOT_FOUND');
    // Le serveur rejette tout complément d'un autre restaurant, même si les
    // interfaces ne l'affichent jamais (§5).
    if (meal.providerId !== data.providerId) {
      throw new ValidationError('Tous les plats doivent appartenir au même restaurant.', 'BON_PLAN_CROSS_PROVIDER_LINE');
    }
    if (!meal.isActive || meal.provider.status !== 'APPROVED') {
      throw new ValidationError('Ce plat n\'est plus disponible.', 'BON_PLAN_MEAL_UNAVAILABLE');
    }
    if (line.role === 'MAIN' && meal.category !== 'MAIN_COURSE') {
      throw new ValidationError('Le plat principal doit être classé "Plat principal".', 'BON_PLAN_MEAL_NOT_CLASSIFIED');
    }
    if (line.role === 'ADDON' && (!meal.category || !ADDON_CATEGORIES.has(meal.category))) {
      throw new ValidationError(
        'Cet ajout doit être une entrée, un dessert ou une boisson.',
        'BON_PLAN_ADDON_CATEGORY_INVALID'
      );
    }
    const resolved = resolveLinePrice(meal, line);
    return {
      role: line.role,
      mealId: meal.id,
      mealNameSnapshot: meal.name,
      includedItemsSnapshot: meal.includedItems,
      quantity: line.quantity,
      ...resolved,
    };
  });

  const totalAmount = lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);
  const commissionAmount = Math.round(totalAmount * BON_PLAN_COMMISSION_RATE);
  const netAmount = totalAmount - commissionAmount;

  return { provider, providerId: data.providerId, lines, totalAmount, commissionAmount, netAmount };
}

export type ResolvedBonPlanPreview = Pick<ResolvedBonPlanComposition,
  'providerId' | 'lines' | 'totalAmount' | 'commissionAmount' | 'netAmount'>;

// No persistence, no payment and no guessed delivery choice in a public preview.
export async function resolveBonPlanPreview(
  data: BonPlanPreviewDTO,
  client: Prisma.TransactionClient | typeof prisma = prisma
): Promise<ResolvedBonPlanPreview> {
  const { providerId, lines, totalAmount, commissionAmount, netAmount } = await resolveBonPlanItems(data, client);
  return { providerId, lines, totalAmount, commissionAmount, netAmount };
}

// Final quotes and checkouts still validate the real reception choice.
export async function resolveBonPlanComposition(
  data: BonPlanCompositionDTO,
  client: Prisma.TransactionClient | typeof prisma = prisma
): Promise<ResolvedBonPlanComposition> {
  const { provider, ...resolved } = await resolveBonPlanItems(data, client);
  if (data.deliveryMethod === 'DELIVERY' && !provider.acceptsDelivery) {
    throw new ValidationError('Ce restaurant ne propose pas la livraison.', 'BON_PLAN_DELIVERY_METHOD_UNAVAILABLE');
  }
  if (data.deliveryMethod === 'PICKUP' && !provider.acceptsPickup) {
    throw new ValidationError('Ce restaurant ne propose pas le retrait sur place.', 'BON_PLAN_DELIVERY_METHOD_UNAVAILABLE');
  }

  return {
    ...resolved,
    deliveryMethod: data.deliveryMethod,
    deliveryAddress: data.deliveryMethod === 'DELIVERY' ? (data.deliveryAddress?.trim() || null) : null,
    deliveryCity: data.deliveryMethod === 'DELIVERY' ? (data.deliveryCity?.trim() || null) : null,
    pickupLocation: data.deliveryMethod === 'PICKUP' ? (data.pickupLocation?.trim() || null) : null,
    note: data.note?.trim() || null,
  };
}
