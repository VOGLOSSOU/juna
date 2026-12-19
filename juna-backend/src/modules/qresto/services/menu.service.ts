import restaurantRepository from '../repositories/restaurant.repository';
import menuRepository from '../repositories/menu.repository';
import { NotFoundError, ConflictError } from '@/utils/errors.util';
import { broadcastQresto } from '../realtime';
import { CreateCategoryDTO, UpdateCategoryDTO, CreateDishDTO, UpdateDishDTO } from '../validators/menu.validator';

async function requireRestaurant(slug: string) {
  const restaurant = await restaurantRepository.findBySlug(slug);
  if (!restaurant) throw new NotFoundError('Restaurant introuvable.', 'RESTAURANT_NOT_FOUND');
  return restaurant;
}

function emitMenuUpdated(restaurantId: string, slug: string, payload: Record<string, unknown> = {}) {
  broadcastQresto(restaurantId, {
    type: 'menu.updated',
    restaurantSlug: slug,
    timestamp: new Date().toISOString(),
    payload,
  });
}

export class QrestoMenuService {
  async getRestaurant(slug: string) {
    return requireRestaurant(slug);
  }

  async getCategories(slug: string) {
    const restaurant = await requireRestaurant(slug);
    return menuRepository.listCategories(restaurant.id);
  }

  async createCategory(slug: string, data: CreateCategoryDTO) {
    const restaurant = await requireRestaurant(slug);
    const existing = await menuRepository.findCategoryByName(restaurant.id, data.name);
    if (existing) throw new ConflictError('Une catégorie portant ce nom existe déjà.', 'CATEGORY_NAME_TAKEN');
    const position = await menuRepository.nextCategoryPosition(restaurant.id);
    const category = await menuRepository.createCategory({ restaurantId: restaurant.id, name: data.name, position });
    emitMenuUpdated(restaurant.id, slug);
    return category;
  }

  async updateCategory(slug: string, categoryId: string, data: UpdateCategoryDTO) {
    const restaurant = await requireRestaurant(slug);
    const category = await menuRepository.findCategoryById(restaurant.id, categoryId);
    if (!category) throw new NotFoundError('Catégorie introuvable.', 'CATEGORY_NOT_FOUND');
    if (data.name !== undefined) {
      const existing = await menuRepository.findCategoryByName(restaurant.id, data.name, categoryId);
      if (existing) throw new ConflictError('Une catégorie portant ce nom existe déjà.', 'CATEGORY_NAME_TAKEN');
    }
    const updated = await menuRepository.updateCategory(categoryId, {
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.position !== undefined ? { position: data.position } : {}),
    });
    emitMenuUpdated(restaurant.id, slug);
    return updated;
  }

  async deleteCategory(slug: string, categoryId: string) {
    const restaurant = await requireRestaurant(slug);
    const category = await menuRepository.findCategoryById(restaurant.id, categoryId);
    if (!category) throw new NotFoundError('Catégorie introuvable.', 'CATEGORY_NOT_FOUND');
    const dishCount = await menuRepository.countDishesInCategory(categoryId);
    if (dishCount > 0) {
      throw new ConflictError('Impossible de supprimer une catégorie contenant des plats.', 'CATEGORY_NOT_EMPTY');
    }
    await menuRepository.deleteCategory(categoryId);
    emitMenuUpdated(restaurant.id, slug);
  }

  async getDishes(slug: string) {
    const restaurant = await requireRestaurant(slug);
    // Volontairement non filtré : les plats épuisés restent visibles côté
    // client (grisés), conformément au contrat documenté.
    return menuRepository.listDishes(restaurant.id);
  }

  async createDish(slug: string, data: CreateDishDTO) {
    const restaurant = await requireRestaurant(slug);
    const category = await menuRepository.findCategoryById(restaurant.id, data.categoryId);
    if (!category) throw new NotFoundError('Catégorie introuvable.', 'CATEGORY_NOT_FOUND');
    const dish = await menuRepository.createDish({
      restaurantId: restaurant.id,
      categoryId: data.categoryId,
      name: data.name,
      description: data.description,
      priceFcfa: data.priceFcfa,
      imageUrl: data.imageUrl,
      available: data.available ?? true,
    });
    emitMenuUpdated(restaurant.id, slug);
    return dish;
  }

  async updateDish(slug: string, dishId: string, data: UpdateDishDTO) {
    const restaurant = await requireRestaurant(slug);
    const dish = await menuRepository.findDishById(restaurant.id, dishId);
    if (!dish) throw new NotFoundError('Plat introuvable.', 'DISH_NOT_FOUND');
    if (data.categoryId) {
      const category = await menuRepository.findCategoryById(restaurant.id, data.categoryId);
      if (!category) throw new NotFoundError('Catégorie introuvable.', 'CATEGORY_NOT_FOUND');
    }
    const updated = await menuRepository.updateDish(dishId, data);
    emitMenuUpdated(restaurant.id, slug);
    return updated;
  }

  async toggleDishAvailability(slug: string, dishId: string, available?: boolean) {
    const restaurant = await requireRestaurant(slug);
    const dish = await menuRepository.findDishById(restaurant.id, dishId);
    if (!dish) throw new NotFoundError('Plat introuvable.', 'DISH_NOT_FOUND');
    const nextAvailable = available ?? !dish.available;
    const updated = await menuRepository.updateDish(dishId, { available: nextAvailable });
    emitMenuUpdated(restaurant.id, slug, { dishId, available: nextAvailable });
    return updated;
  }

  async deleteDish(slug: string, dishId: string) {
    const restaurant = await requireRestaurant(slug);
    const dish = await menuRepository.findDishById(restaurant.id, dishId);
    if (!dish) throw new NotFoundError('Plat introuvable.', 'DISH_NOT_FOUND');
    // L'historique des commandes/reçus garde un snapshot (dishName, unitPriceFcfa)
    // dans QrestoOrder.items : supprimer le plat ne casse jamais cet historique.
    await menuRepository.deleteDish(dishId);
    emitMenuUpdated(restaurant.id, slug);
  }
}

export default new QrestoMenuService();
