import { Prisma } from '@prisma/client';
import prisma from '@/config/database';
import { NotFoundError } from '@/utils/errors.util';
import type { BonPlanCatalogueQueryDTO } from '@/validators/bon-plan.validator';

const MEAL_WITH_PRICINGS = {
  pricings: { select: { id: true, label: true, price: true }, orderBy: { price: 'asc' as const } },
} as const;

const ADDON_CATEGORIES = ['STARTER', 'DESSERT', 'DRINK'] as const;

// Catalogue public des Bons plans : les 3 derniers plats principaux publiés
// et actifs, PAR RESTAURANT (§2.1, §5) — jamais un simple `take: 3` global.
export class BonPlanCatalogueService {
  async listFeatured(opts: Partial<BonPlanCatalogueQueryDTO> = {}) {
    if (opts.view === 'meals' || opts.sort || opts.search || opts.deliveryMethod) {
      return this.listMeals(opts);
    }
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

  // Vue par plat : sélection top-3 avant recherche, tri global avant pagination.
  // La réponse conserve {provider, meals} pour les consommateurs existants,
  // avec un seul plat par entrée et un total compté en plats (view=meals).
  private async listMeals(opts: Partial<BonPlanCatalogueQueryDTO>) {
    const page = Math.max(1, opts.page ?? 1);
    const limit = Math.min(50, Math.max(1, opts.limit ?? 20));
    const pattern = `%${(opts.search ?? '').replace(/[\\%_]/g, '\\$&')}%`;
    const ranked = Prisma.sql`
      WITH ranked AS (
        SELECT m.id, m.name, m."createdAt", p."businessName",
          ROW_NUMBER() OVER (PARTITION BY m."providerId"
            ORDER BY m."createdAt" DESC, m.id DESC) AS position,
          CASE m."priceType"
            WHEN 'RANGE' THEN m."priceMin"
            WHEN 'MULTIPLE' THEN (SELECT MIN(mp.price) FROM meal_pricings mp WHERE mp."mealId" = m.id)
            ELSE m.price END AS "sortPrice"
        FROM meals m JOIN providers p ON p.id = m."providerId"
        WHERE m.category = 'MAIN_COURSE' AND m."isActive" = true AND p.status = 'APPROVED'
          ${opts.cityId ? Prisma.sql`AND p."cityId" = ${opts.cityId}::uuid` : Prisma.empty}
          ${opts.deliveryMethod === 'DELIVERY' ? Prisma.sql`AND p."acceptsDelivery" = true` : Prisma.empty}
          ${opts.deliveryMethod === 'PICKUP' ? Prisma.sql`AND p."acceptsPickup" = true` : Prisma.empty}
      ), featured AS (
        SELECT * FROM ranked WHERE position <= 3
          ${opts.search ? Prisma.sql`AND (name ILIKE ${pattern} OR "businessName" ILIKE ${pattern})` : Prisma.empty}
      )`;
    const order = opts.sort === 'price_asc' ? Prisma.sql`"sortPrice" ASC NULLS LAST, "createdAt" DESC, id DESC`
      : opts.sort === 'price_desc' ? Prisma.sql`"sortPrice" DESC NULLS LAST, "createdAt" DESC, id DESC`
      : opts.sort === 'oldest' ? Prisma.sql`"createdAt" ASC, id ASC`
      : Prisma.sql`"createdAt" DESC, id DESC`;
    return prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        ${ranked} SELECT id FROM featured ORDER BY ${order}
        LIMIT ${limit} OFFSET ${(page - 1) * limit}`);
      const [count] = await tx.$queryRaw<{ total: number }[]>(Prisma.sql`
        ${ranked} SELECT COUNT(*)::int AS total FROM featured`);
      const meals = await tx.meal.findMany({
        where: { id: { in: rows.map((row) => row.id) } },
        include: { ...MEAL_WITH_PRICINGS, provider: { select: {
          id: true, businessName: true, logo: true, acceptsDelivery: true,
          acceptsPickup: true, cityId: true,
        } } },
      });
      const byId = new Map(meals.map((meal) => [meal.id, meal]));
      const items = rows.map(({ id }) => {
        const { provider, ...meal } = byId.get(id)!;
        return { provider, meals: [meal] };
      });
      return { items, total: count.total, page, limit,
        totalPages: Math.max(1, Math.ceil(count.total / limit)) };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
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
