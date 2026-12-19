import prisma from '@/config/database';
import { Prisma } from '@prisma/client';

export class QrestoRestaurantRepository {
  findBySlug(slug: string) {
    return prisma.qrestoRestaurant.findUnique({ where: { slug } });
  }
  findById(id: string) {
    return prisma.qrestoRestaurant.findUnique({ where: { id } });
  }
  create(client: Prisma.TransactionClient | typeof prisma, data: { slug: string; name: string }) {
    return client.qrestoRestaurant.create({ data });
  }
}

export default new QrestoRestaurantRepository();
