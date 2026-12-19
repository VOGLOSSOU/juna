import { Request, Response } from 'express';
import menuService from '../services/menu.service';

export class QrestoMenuController {
  async getRestaurant(req: Request, res: Response) {
    const restaurant = await menuService.getRestaurant(req.params.slug);
    res.status(200).json(restaurant);
  }

  async getCategories(req: Request, res: Response) {
    const categories = await menuService.getCategories(req.params.slug);
    res.status(200).json(categories);
  }

  async createCategory(req: Request, res: Response) {
    const category = await menuService.createCategory(req.params.slug, req.body);
    res.status(201).json(category);
  }

  async updateCategory(req: Request, res: Response) {
    const category = await menuService.updateCategory(req.params.slug, req.params.categoryId, req.body);
    res.status(200).json(category);
  }

  async deleteCategory(req: Request, res: Response) {
    await menuService.deleteCategory(req.params.slug, req.params.categoryId);
    res.status(204).send();
  }

  async getDishes(req: Request, res: Response) {
    const dishes = await menuService.getDishes(req.params.slug);
    res.status(200).json(dishes);
  }

  async createDish(req: Request, res: Response) {
    const dish = await menuService.createDish(req.params.slug, req.body);
    res.status(201).json(dish);
  }

  async updateDish(req: Request, res: Response) {
    const dish = await menuService.updateDish(req.params.slug, req.params.dishId, req.body);
    res.status(200).json(dish);
  }

  async toggleDishAvailability(req: Request, res: Response) {
    const dish = await menuService.toggleDishAvailability(req.params.slug, req.params.dishId, req.body?.available);
    res.status(200).json(dish);
  }

  async deleteDish(req: Request, res: Response) {
    await menuService.deleteDish(req.params.slug, req.params.dishId);
    res.status(204).send();
  }
}

export default new QrestoMenuController();
