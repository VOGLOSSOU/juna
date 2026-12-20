import prisma from '@/config/database';
import junaOfferRepository from '@/repositories/juna-offer.repository';
import { NotFoundError, ConflictError } from '@/utils/errors.util';
import type { CreateJunaOfferDTO, UpdateJunaOfferDTO } from '@/validators/juna.validator';

export class JunaOfferService {
  async create(data: CreateJunaOfferDTO) {
    return junaOfferRepository.create(data);
  }

  async update(id: string, data: UpdateJunaOfferDTO) {
    const offer = await junaOfferRepository.findById(id);
    if (!offer) throw new NotFoundError('Offre Juna introuvable', 'JUNA_OFFER_NOT_FOUND');
    return junaOfferRepository.update(id, data);
  }

  async getById(id: string) {
    const offer = await junaOfferRepository.findById(id);
    if (!offer) throw new NotFoundError('Offre Juna introuvable', 'JUNA_OFFER_NOT_FOUND');
    return offer;
  }

  async list(includeInactive: boolean) {
    return junaOfferRepository.findMany(includeInactive);
  }

  async addItem(offerId: string, mealId: string) {
    const offer = await junaOfferRepository.findById(offerId);
    if (!offer) throw new NotFoundError('Offre Juna introuvable', 'JUNA_OFFER_NOT_FOUND');
    const meal = await prisma.meal.findUnique({ where: { id: mealId } });
    if (!meal) throw new NotFoundError('Plat introuvable', 'MEAL_NOT_FOUND');
    const existing = await junaOfferRepository.findItem(offerId, mealId);
    if (existing) throw new ConflictError('Ce plat est déjà dans l\'offre', 'JUNA_OFFER_ITEM_EXISTS');
    await junaOfferRepository.addItem(offerId, mealId);
    return junaOfferRepository.findById(offerId);
  }

  async removeItem(offerId: string, mealId: string) {
    const existing = await junaOfferRepository.findItem(offerId, mealId);
    if (!existing) throw new NotFoundError('Ce plat n\'est pas dans l\'offre', 'JUNA_OFFER_ITEM_NOT_FOUND');
    await junaOfferRepository.removeItem(offerId, mealId);
    return junaOfferRepository.findById(offerId);
  }
}

export default new JunaOfferService();
