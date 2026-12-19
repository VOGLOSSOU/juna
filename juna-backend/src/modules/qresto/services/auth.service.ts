import { randomUUID } from 'crypto';
import bcrypt from 'bcrypt';
import prisma from '@/config/database';
import { env } from '@/config/env';
import staffRepository from '../repositories/staff.repository';
import restaurantRepository from '../repositories/restaurant.repository';
import { UnauthorizedError, ForbiddenError, ConflictError } from '@/utils/errors.util';
import { generateQrestoAccessToken } from '../utils/qresto-jwt.util';
import { QrestoLoginDTO, QrestoRegisterDTO } from '../validators/auth.validator';

function sanitize(staff: {
  id: string;
  restaurantId: string;
  name: string;
  email: string;
  role: string;
  active: boolean;
  createdAt: Date;
}) {
  return {
    id: staff.id,
    restaurantId: staff.restaurantId,
    name: staff.name,
    email: staff.email,
    role: staff.role,
    active: staff.active,
    createdAt: staff.createdAt,
  };
}

function slugify(input: string): string {
  const base = input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return base || 'resto';
}

export class QrestoAuthService {
  async login(data: QrestoLoginDTO) {
    const staff = await staffRepository.findByEmail(data.email);
    if (!staff) throw new UnauthorizedError('Email ou mot de passe incorrect.');
    const valid = await bcrypt.compare(data.password, staff.passwordHash);
    if (!valid) throw new UnauthorizedError('Email ou mot de passe incorrect.');
    if (!staff.active) throw new ForbiddenError('Ce compte est désactivé. Contactez le gérant.');

    const token = generateQrestoAccessToken({
      staffId: staff.id,
      restaurantId: staff.restaurantId,
      email: staff.email,
      role: staff.role,
    });
    return { user: sanitize(staff), token, restaurantSlug: staff.restaurant.slug };
  }

  // Inscription self-service d'un nouveau restaurant : crée le restaurant et
  // son premier compte (toujours admin) dans la même transaction. Seul chemin
  // public capable de créer un compte admin directement.
  async register(data: QrestoRegisterDTO) {
    const existingStaff = await staffRepository.findByEmail(data.email);
    if (existingStaff) {
      throw new ConflictError('Un compte existe déjà avec cet email.', 'EMAIL_TAKEN');
    }

    const base = slugify(data.restaurantName);
    let slug = base;
    for (let attempt = 0; attempt < 5; attempt++) {
      const existing = await restaurantRepository.findBySlug(slug);
      if (!existing) break;
      slug = `${base}-${randomUUID().slice(0, 4)}`;
    }

    const passwordHash = await bcrypt.hash(data.password, env.bcryptRounds);
    const { restaurant, staff } = await prisma.$transaction(async (tx) => {
      const restaurant = await restaurantRepository.create(tx, { slug, name: data.restaurantName });
      const staff = await staffRepository.createAdmin(tx, {
        restaurantId: restaurant.id,
        name: data.adminName,
        email: data.email,
        passwordHash,
      });
      return { restaurant, staff };
    });

    const token = generateQrestoAccessToken({
      staffId: staff.id,
      restaurantId: staff.restaurantId,
      email: staff.email,
      role: staff.role,
    });
    return { user: sanitize(staff), token, restaurantSlug: restaurant.slug };
  }

  async getSession(staffId: string) {
    const staff = await staffRepository.findById(staffId);
    if (!staff) throw new UnauthorizedError('Session invalide.');
    if (!staff.active) throw new ForbiddenError('Ce compte est désactivé.');
    return { user: sanitize(staff), restaurantSlug: staff.restaurant.slug };
  }
}

export default new QrestoAuthService();
