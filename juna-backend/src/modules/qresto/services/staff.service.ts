import bcrypt from 'bcrypt';
import { env } from '@/config/env';
import restaurantRepository from '../repositories/restaurant.repository';
import staffRepository from '../repositories/staff.repository';
import { NotFoundError, ConflictError, ForbiddenError } from '@/utils/errors.util';
import { broadcastQresto } from '../realtime';
import { CreateStaffDTO, UpdateStaffDTO } from '../validators/staff.validator';

async function requireRestaurant(slug: string) {
  const restaurant = await restaurantRepository.findBySlug(slug);
  if (!restaurant) throw new NotFoundError('Restaurant introuvable.', 'RESTAURANT_NOT_FOUND');
  return restaurant;
}

function emitStaffUpdated(restaurantId: string, slug: string) {
  broadcastQresto(restaurantId, {
    type: 'staff.updated',
    restaurantSlug: slug,
    timestamp: new Date().toISOString(),
    payload: {},
  });
}

function sanitize<T extends { passwordHash?: string }>(account: T) {
  const { passwordHash, ...rest } = account;
  return rest;
}

export class QrestoStaffService {
  async listStaff(slug: string) {
    const restaurant = await requireRestaurant(slug);
    const accounts = await staffRepository.listByRestaurant(restaurant.id);
    return accounts.map(sanitize);
  }

  async createStaff(slug: string, data: CreateStaffDTO) {
    const restaurant = await requireRestaurant(slug);
    const existing = await staffRepository.findByEmail(data.email);
    if (existing) throw new ConflictError('Un compte avec cet email existe déjà.', 'EMAIL_TAKEN');
    const passwordHash = await bcrypt.hash(data.password, env.bcryptRounds);
    const account = await staffRepository.create({
      restaurantId: restaurant.id,
      name: data.name,
      email: data.email,
      passwordHash,
      role: data.role,
    });
    emitStaffUpdated(restaurant.id, slug);
    return sanitize(account);
  }

  async updateStaff(slug: string, staffId: string, data: UpdateStaffDTO) {
    const restaurant = await requireRestaurant(slug);
    const account = await staffRepository.findByIdInRestaurant(restaurant.id, staffId);
    if (!account) throw new NotFoundError('Compte introuvable.', 'STAFF_NOT_FOUND');

    if (account.role === 'admin' && (data.role !== undefined || data.active === false)) {
      throw new ForbiddenError(
        'Le compte Gérant principal ne peut pas changer de rôle ni être désactivé.',
        'ADMIN_ACCOUNT_PROTECTED'
      );
    }
    if (data.email) {
      const existing = await staffRepository.findByEmail(data.email);
      if (existing && existing.id !== staffId) {
        throw new ConflictError('Un compte avec cet email existe déjà.', 'EMAIL_TAKEN');
      }
    }

    const updateData: Record<string, unknown> = {};
    if (data.name !== undefined) updateData.name = data.name;
    if (data.email !== undefined) updateData.email = data.email;
    if (data.role !== undefined) updateData.role = data.role;
    if (data.active !== undefined) updateData.active = data.active;
    if (data.password) updateData.passwordHash = await bcrypt.hash(data.password, env.bcryptRounds);

    const updated = await staffRepository.update(staffId, updateData);
    emitStaffUpdated(restaurant.id, slug);
    return sanitize(updated);
  }

  async toggleActive(slug: string, staffId: string) {
    const restaurant = await requireRestaurant(slug);
    const account = await staffRepository.findByIdInRestaurant(restaurant.id, staffId);
    if (!account) throw new NotFoundError('Compte introuvable.', 'STAFF_NOT_FOUND');
    if (account.role === 'admin') {
      throw new ForbiddenError('Le compte Gérant principal ne peut pas être désactivé.', 'ADMIN_ACCOUNT_PROTECTED');
    }
    const updated = await staffRepository.update(staffId, { active: !account.active });
    emitStaffUpdated(restaurant.id, slug);
    return sanitize(updated);
  }
}

export default new QrestoStaffService();
