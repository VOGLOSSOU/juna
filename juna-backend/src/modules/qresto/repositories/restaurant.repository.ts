import prisma from '@/config/database';

export class QrestoRestaurantRepository {
  findBySlug(slug: string) {
    return prisma.qrestoRestaurant.findUnique({ where: { slug } });
  }
  findById(id: string) {
    return prisma.qrestoRestaurant.findUnique({ where: { id } });
  }
}

export default new QrestoRestaurantRepository();
