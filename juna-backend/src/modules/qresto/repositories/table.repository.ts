import prisma from '@/config/database';
import { Prisma, QrestoTableStatus } from '@prisma/client';

type Client = Prisma.TransactionClient | typeof prisma;

export class QrestoTableRepository {
  listTables(restaurantId: string) {
    return prisma.qrestoTable.findMany({ where: { restaurantId }, orderBy: { tableNumber: 'asc' } });
  }
  findByNumber(restaurantId: string, tableNumber: number) {
    return prisma.qrestoTable.findUnique({ where: { restaurantId_tableNumber: { restaurantId, tableNumber } } });
  }
  findById(restaurantId: string, tableId: string) {
    return prisma.qrestoTable.findFirst({ where: { id: tableId, restaurantId } });
  }
  createTable(restaurantId: string, tableNumber: number) {
    return prisma.qrestoTable.create({ data: { restaurantId, tableNumber, status: 'free' } });
  }
  // `client` est obligatoire et explicite : passer `tx` depuis une transaction
  // en cours (jamais le client global, qui provoquerait un auto-blocage sur le
  // verrou de ligne posé par lockTable au sein de cette même transaction).
  updateTable(client: Client, tableId: string, data: Prisma.QrestoTableUpdateInput) {
    return client.qrestoTable.update({ where: { id: tableId }, data });
  }
  deleteTable(tableId: string) {
    return prisma.qrestoTable.delete({ where: { id: tableId } });
  }

  // Verrou de ligne pour sérialiser toute transition concurrente sur une même
  // table (nouvelle commande, demande d'addition, paiement, libération).
  async lockTable(tx: Prisma.TransactionClient, tableId: string) {
    await tx.$queryRaw`SELECT id FROM qresto_tables WHERE id = ${tableId}::uuid FOR UPDATE`;
  }

  // Suit le pointeur `activeSessionId` de la table — jamais une recherche par
  // statut seul : une session clôturée garde son dernier statut (ex. 'paid')
  // et resterait sinon trouvée comme « active » après la libération de la table.
  async findActiveSession(restaurantId: string, tableNumber: number) {
    const table = await this.findByNumber(restaurantId, tableNumber);
    if (!table?.activeSessionId) return null;
    return this.findSessionById(table.activeSessionId);
  }
  findSessionById(sessionId: string) {
    return prisma.qrestoTableSession.findUnique({ where: { id: sessionId } });
  }
  createSession(
    tx: Prisma.TransactionClient,
    data: { restaurantId: string; tableNumber: number; status: QrestoTableStatus }
  ) {
    return tx.qrestoTableSession.create({ data });
  }
  updateSession(
    tx: Prisma.TransactionClient,
    sessionId: string,
    data: Prisma.QrestoTableSessionUpdateInput
  ) {
    return tx.qrestoTableSession.update({ where: { id: sessionId }, data });
  }
}

export default new QrestoTableRepository();
