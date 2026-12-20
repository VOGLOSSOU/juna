import prisma from '@/config/database';
import { Order, OrderStatus, DeliveryMethod, Prisma } from '@prisma/client';

export class OrderRepository {
  /**
   * Créer une commande
   */
  async create(data: Prisma.OrderCreateInput): Promise<Order> {
    return prisma.order.create({
      data,
    });
  }

  /**
   * Trouver une commande par ID
   */
  async findById(id: string): Promise<Order | null> {
    return prisma.order.findUnique({
      where: { id },
    });
  }

  /**
   * Trouver une commande par ID avec relations
   */
  async findByIdWithRelations(id: string): Promise<
    | (Order & {
        user: { id: string; name: string; email: string; phone: string | null };
        subscription: {
          id: string;
          name: string;
          instructions: string | null;
          serviceDaysCount: number | null;
          price: number;
          providerPrice: number;
          provider: {
            id: string;
            businessName: string;
            user: { phone: string | null };
          };
        } | null;
        payment: { id: string; status: string; amount: number; method: string } | null;
      })
    | null
  > {
    return prisma.order.findUnique({
      where: { id },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            phone: true,
          },
        },
        subscription: {
          select: {
            id: true,
            name: true,
            instructions: true,
            serviceDaysCount: true,
            price: true,
            providerPrice: true,
            provider: {
              select: {
                id: true,
                businessName: true,
                user: { select: { phone: true } },
              },
            },
          },
        },
        payment: {
          select: {
            id: true,
            status: true,
            amount: true,
            method: true,
          },
        },
      },
    });
  }

  /**
   * Trouver une commande par numéro de commande
   */
  async findByOrderNumber(orderNumber: string): Promise<Order | null> {
    return prisma.order.findUnique({
      where: { orderNumber },
    });
  }

  /**
   * Trouver une commande par QR code
   */
  async findByQrCode(qrCode: string): Promise<Order | null> {
    return prisma.order.findUnique({
      where: { qrCode },
    });
  }

  /**
   * Trouver les commandes d'un utilisateur
   */
  async findByUserId(userId: string): Promise<Order[]> {
    return prisma.order.findMany({
      where: { userId },
      include: {
        subscription: {
          select: {
            id: true,
            name: true,
            instructions: true,
            serviceDaysCount: true,
            price: true,
            providerPrice: true,
            provider: {
              select: {
                businessName: true,
              },
            },
          },
        },
        payment: {
          select: {
            status: true,
            amount: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Trouver les commandes d'un fournisseur (via abonnements)
   */
  async findByProviderId(providerId: string): Promise<Order[]> {
    return prisma.order.findMany({
      where: {
        subscription: {
          providerId,
        },
      },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            phone: true,
          },
        },
        subscription: {
          select: {
            id: true,
            name: true,
            instructions: true,
            serviceDaysCount: true,
            price: true,
            providerPrice: true,
            provider: {
              select: {
                businessName: true,
              },
            },
          },
        },
        payment: {
          select: {
            status: true,
            amount: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Trouver les commandes d'un abonnement
   */
  async findBySubscriptionId(subscriptionId: string): Promise<Order[]> {
    return prisma.order.findMany({
      where: { subscriptionId },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Lister les commandes avec filtres (admin)
   */
  async findAll(filters?: {
    userId?: string;
    subscriptionId?: string;
    providerId?: string;
    status?: OrderStatus;
    deliveryMethod?: DeliveryMethod;
    page?: number;
    limit?: number;
  }): Promise<{ data: Order[]; total: number; page: number; totalPages: number }> {
    const where: Prisma.OrderWhereInput = {};

    if (filters?.userId) where.userId = filters.userId;
    if (filters?.subscriptionId) where.subscriptionId = filters.subscriptionId;
    if (filters?.providerId) {
      where.subscription = { provider: { id: filters.providerId } };
    }
    if (filters?.status) where.status = filters.status;
    if (filters?.deliveryMethod) where.deliveryMethod = filters.deliveryMethod;

    const page = Math.max(1, filters?.page ?? 1);
    const limit = Math.min(100, Math.max(1, filters?.limit ?? 20));
    const skip = (page - 1) * limit;

    const [data, total] = await Promise.all([
      prisma.order.findMany({
        where,
        include: {
          user: { select: { id: true, name: true, email: true } },
          subscription: {
            select: {
              id: true,
              name: true,
              instructions: true,
              serviceDaysCount: true,
              provider: { select: { businessName: true } },
            },
          },
          payment: { select: { status: true, amount: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      prisma.order.count({ where }),
    ]);

    return { data, total, page, totalPages: Math.ceil(total / limit) };
  }

  /**
   * Mettre à jour une commande
   */
  async update(id: string, data: Prisma.OrderUpdateInput): Promise<Order> {
    return prisma.order.update({
      where: { id },
      data,
    });
  }

  /**
   * Mettre à jour le statut d'une commande
   */
  async updateStatus(id: string, status: OrderStatus): Promise<Order> {
    return prisma.order.update({
      where: { id },
      data: { 
        status,
        ...(status === 'COMPLETED' ? { completedAt: new Date() } : {}),
      },
    });
  }

  /**
   * Mettre à jour le QR code
   */
  async updateQrCode(id: string, qrCode: string): Promise<Order> {
    return prisma.order.update({
      where: { id },
      data: { qrCode },
    });
  }

  /**
   * Supprimer une commande
   */
  async delete(id: string): Promise<Order> {
    return prisma.order.delete({
      where: { id },
    });
  }

  /**
   * Compter les commandes d'un utilisateur
   */
  async countByUser(userId: string): Promise<number> {
    return prisma.order.count({
      where: { userId },
    });
  }

  /**
   * Compter les commandes par statut
   */
  async countByStatus(status: OrderStatus): Promise<number> {
    return prisma.order.count({
      where: { status },
    });
  }

  /**
   * Compter les commandes d'un abonnement
   */
  async countBySubscription(subscriptionId: string): Promise<number> {
    return prisma.order.count({
      where: { subscriptionId },
    });
  }

  /**
   * Compter les commandes d'un fournisseur
   */
  async countByProvider(providerId: string): Promise<number> {
    return prisma.order.count({
      where: {
        subscription: {
          providerId,
        },
      },
    });
  }

  /**
   * Obtenir le prochain numéro de commande
   */
  // One PostgreSQL sequence shared by subscriptions and Juna orders.
  // nextval is atomic and is not rolled back: deletion/rollback never reuses a number.
  async getNextOrderNumber(client: Prisma.TransactionClient | typeof prisma = prisma): Promise<string> {
    const [row] = await client.$queryRaw<Array<{ value: bigint }>>`
      SELECT nextval('order_number_seq'::regclass) AS value
    `;
    const date = new Date();
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    return `ORD-${year}${month}-${row.value.toString().padStart(5, '0')}`;
  }

}

export default new OrderRepository();
