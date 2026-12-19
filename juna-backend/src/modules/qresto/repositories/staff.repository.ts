import prisma from '@/config/database';
import { Prisma, QrestoStaffRole } from '@prisma/client';

export class QrestoStaffRepository {
  findByEmail(email: string) {
    return prisma.qrestoStaffAccount.findUnique({
      where: { email },
      include: { restaurant: { select: { id: true, slug: true } } },
    });
  }
  findById(staffId: string) {
    return prisma.qrestoStaffAccount.findUnique({
      where: { id: staffId },
      include: { restaurant: { select: { id: true, slug: true } } },
    });
  }
  listByRestaurant(restaurantId: string) {
    return prisma.qrestoStaffAccount.findMany({
      where: { restaurantId },
      orderBy: { createdAt: 'asc' },
    });
  }
  findByIdInRestaurant(restaurantId: string, staffId: string) {
    return prisma.qrestoStaffAccount.findFirst({ where: { id: staffId, restaurantId } });
  }
  create(data: {
    restaurantId: string;
    name: string;
    email: string;
    passwordHash: string;
    role: 'kitchen' | 'staff';
  }) {
    return prisma.qrestoStaffAccount.create({ data });
  }
  // Distinct de create() : réservé à l'inscription d'un nouveau restaurant
  // (seul chemin autorisé à créer un compte admin directement, jamais exposé
  // via staff.service.ts qui ne valide que 'kitchen'/'staff').
  createAdmin(
    client: Prisma.TransactionClient | typeof prisma,
    data: { restaurantId: string; name: string; email: string; passwordHash: string }
  ) {
    return client.qrestoStaffAccount.create({ data: { ...data, role: QrestoStaffRole.admin } });
  }
  update(staffId: string, data: Prisma.QrestoStaffAccountUpdateInput) {
    return prisma.qrestoStaffAccount.update({ where: { id: staffId }, data });
  }
}

export default new QrestoStaffRepository();
