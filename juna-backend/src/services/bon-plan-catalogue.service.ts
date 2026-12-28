import { Prisma } from '@prisma/client';
import prisma from '@/config/database';
import { NotFoundError } from '@/utils/errors.util';

const MEAL_WITH_PRICINGS = {
  pricings: { select: { id: true, label: true, price: true }, orderBy: { price: 'asc' as const } },
} as const;

const ADDON_CATEGORIES = ['STARTER', 'DESSERT', 'DRINK'] as const;

// Catalogue public des Bons plans : les 3 derniers plats principaux publiés
// et actifs, PAR RESTAURANT (§2.1, §5) — jamais un simple `take: 3` global.
export class BonPlanCatalogueService {
  async listFeatured(opts: { cityId?: string; page?: number; limit?: number } = {}) {
    const page = Math.max(1, opts.page ?? 1);
    const limit = Math.min(50, Math.max(1, opts.limit ?? 20));
    const where: Prisma.ProviderWhereInput = {
      status: 'APPROVED',
      ...(opts.cityId ? { cityId: opts.cityId } : {}),
      meals: { some: { category: 'MAIN_COURSE', isActive: true } },
    };
    const [providers, total] = await Promise.all([
      prisma.provider.findMany({
        where,
        orderBy: { businessName: 'asc' },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          businessName: true,
          logo: true,
          acceptsDelivery: true,
          acceptsPickup: true,
          cityId: true,
        },
      }),
      prisma.provider.count({ where }),
    ]);
    const items = await Promise.all(
      providers.map(async (provider) => {
        const meals = await prisma.meal.findMany({
          where: { providerId: provider.id, category: 'MAIN_COURSE', isActive: true },
          include: MEAL_WITH_PRICINGS,
          // Les plus récemment publiés d'abord ; une modification de prix/texte
          // ne doit jamais faire remonter un ancien plat (§2.1).
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 3,
        });
        return { provider, meals };
      })
    );
    return { items, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
  }

  // Détail d'un Bon plan : le plat principal, ses variantes/montant encadré,
  // et les ajouts actifs du même restaurant, groupés par catégorie (§5).
  async getMealDetail(mealId: string) {
    const meal = await prisma.meal.findUnique({
      where: { id: mealId },
      include: {
        ...MEAL_WITH_PRICINGS,
        provider: {
          select: { id: true, businessName: true, logo: true, status: true, acceptsDelivery: true, acceptsPickup: true },
        },
      },
    });
    if (!meal || meal.category !== 'MAIN_COURSE' || !meal.isActive || meal.provider.status !== 'APPROVED') {
      throw new NotFoundError('Bon plan introuvable', 'BON_PLAN_MEAL_NOT_FOUND');
    }
    const addons = await prisma.meal.findMany({
      where: {
        providerId: meal.providerId,
        isActive: true,
        category: { in: [...ADDON_CATEGORIES] },
        id: { not: meal.id },
      },
      include: MEAL_WITH_PRICINGS,
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
    });
    return { meal, addons };
  }
}

export default new BonPlanCatalogueService();
