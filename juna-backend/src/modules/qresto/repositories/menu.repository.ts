import prisma from '@/config/database';
import { Prisma } from '@prisma/client';

export class QrestoMenuRepository {
  listCategories(restaurantId: string) {
    return prisma.qrestoCategory.findMany({
      where: { restaurantId },
      orderBy: { position: 'asc' },
    });
  }
  findCategoryByName(restaurantId: string, name: string, excludeId?: string) {
    return prisma.qrestoCategory.findFirst({
      where: {
        restaurantId,
        name: { equals: name, mode: 'insensitive' },
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
    });
  }
  async nextCategoryPosition(restaurantId: string): Promise<number> {
    const max = await prisma.qrestoCategory.aggregate({
      where: { restaurantId },
      _max: { position: true },
    });
    return (max._max.position ?? 0) + 1;
  }
  createCategory(data: { restaurantId: string; name: string; position: number }) {
    return prisma.qrestoCategory.create({ data });
  }
  findCategoryById(restaurantId: string, categoryId: string) {
    return prisma.qrestoCategory.findFirst({ where: { id: categoryId, restaurantId } });
  }
  updateCategory(categoryId: string, data: Prisma.QrestoCategoryUpdateInput) {
    return prisma.qrestoCategory.update({ where: { id: categoryId }, data });
  }
  countDishesInCategory(categoryId: string) {
    return prisma.qrestoDish.count({ where: { categoryId } });
  }
  deleteCategory(categoryId: string) {
    return prisma.qrestoCategory.delete({ where: { id: categoryId } });
  }

  listDishes(restaurantId: string) {
    return prisma.qrestoDish.findMany({ where: { restaurantId }, orderBy: { createdAt: 'asc' } });
  }
  findDishById(restaurantId: string, dishId: string) {
    return prisma.qrestoDish.findFirst({ where: { id: dishId, restaurantId } });
  }
  createDish(data: {
    restaurantId: string;
    categoryId: string;
    name: string;
    description: string;
    priceFcfa: number;
    imageUrl: string;
    available?: boolean;
  }) {
    return prisma.qrestoDish.create({ data });
  }
  updateDish(dishId: string, data: Prisma.QrestoDishUpdateInput) {
    return prisma.qrestoDish.update({ where: { id: dishId }, data });
  }
  deleteDish(dishId: string) {
    return prisma.qrestoDish.delete({ where: { id: dishId } });
  }
}

export default new QrestoMenuRepository();
