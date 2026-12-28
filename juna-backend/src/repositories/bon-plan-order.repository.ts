import prisma from '@/config/database';
import { Prisma } from '@prisma/client';

export class BonPlanOrderRepository {
  // Séquence Postgres dédiée (bon_plan_order_number_seq), jamais order_number_seq :
  // nextval est atomique et n'est jamais rejoué par un rollback.
  async getNextOrderNumber(client: Prisma.TransactionClient | typeof prisma = prisma): Promise<string> {
    const [row] = await client.$queryRaw<Array<{ value: bigint }>>`
      SELECT nextval('bon_plan_order_number_seq'::regclass) AS value
    `;
    const date = new Date();
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    return `BP-${year}${month}-${row.value.toString().padStart(5, '0')}`;
  }
}

export default new BonPlanOrderRepository();
