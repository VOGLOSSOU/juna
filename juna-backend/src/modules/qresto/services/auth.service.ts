import bcrypt from 'bcrypt';
import staffRepository from '../repositories/staff.repository';
import { UnauthorizedError, ForbiddenError } from '@/utils/errors.util';
import { generateQrestoAccessToken } from '../utils/qresto-jwt.util';
import { QrestoLoginDTO } from '../validators/auth.validator';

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
    return { user: sanitize(staff), token };
  }

  async getSession(staffId: string) {
    const staff = await staffRepository.findById(staffId);
    if (!staff) throw new UnauthorizedError('Session invalide.');
    if (!staff.active) throw new ForbiddenError('Ce compte est désactivé.');
    return sanitize(staff);
  }
}

export default new QrestoAuthService();
