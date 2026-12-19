import prisma from '@/config/database';
import { Prisma } from '@prisma/client';

export class QrestoStaffRepository {
  findByEmail(email: string) {
    return prisma.qrestoStaffAccount.findUnique({
      where: { email },
      include: { restaurant: { select: { id: true, slug: true } } },
    });
  }
  findById(staffId: string) {
    return prisma.qrestoStaffAccount.findUnique({ where: { id: staffId } });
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
  update(staffId: string, data: Prisma.QrestoStaffAccountUpdateInput) {
    return prisma.qrestoStaffAccount.update({ where: { id: staffId }, data });
  }
}

export default new QrestoStaffRepository();
