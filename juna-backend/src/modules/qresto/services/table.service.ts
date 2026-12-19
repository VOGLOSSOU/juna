import prisma from '@/config/database';
import restaurantRepository from '../repositories/restaurant.repository';
import tableRepository from '../repositories/table.repository';
import { NotFoundError, ConflictError } from '@/utils/errors.util';
import { broadcastQresto } from '../realtime';
import { CreateTableDTO, UpdateTableNumberDTO } from '../validators/table.validator';

async function requireRestaurant(slug: string) {
  const restaurant = await restaurantRepository.findBySlug(slug);
  if (!restaurant) throw new NotFoundError('Restaurant introuvable.', 'RESTAURANT_NOT_FOUND');
  return restaurant;
}

function emitTableUpdated(restaurantId: string, slug: string, payload: Record<string, unknown>) {
  broadcastQresto(restaurantId, {
    type: 'table.updated',
    restaurantSlug: slug,
    timestamp: new Date().toISOString(),
    payload,
  });
}

export class QrestoTableService {
  async listTables(slug: string) {
    const restaurant = await requireRestaurant(slug);
    return tableRepository.listTables(restaurant.id);
  }

  async getTable(slug: string, tableNumber: number) {
    const restaurant = await requireRestaurant(slug);
    const table = await tableRepository.findByNumber(restaurant.id, tableNumber);
    if (!table) throw new NotFoundError('Table introuvable.', 'TABLE_NOT_FOUND');
    return table;
  }

  async getActiveSession(slug: string, tableNumber: number) {
    const restaurant = await requireRestaurant(slug);
    return tableRepository.findActiveSession(restaurant.id, tableNumber);
  }

  async requestBill(slug: string, tableNumber: number) {
    const restaurant = await requireRestaurant(slug);
    const table = await tableRepository.findByNumber(restaurant.id, tableNumber);
    if (!table) throw new NotFoundError('Table introuvable.', 'TABLE_NOT_FOUND');

    const updated = await prisma.$transaction(async (tx) => {
      await tableRepository.lockTable(tx, table.id);
      const current = await tx.qrestoTable.findUniqueOrThrow({ where: { id: table.id } });
      if (current.status === 'paid') {
        throw new ConflictError('Cette table est déjà payée.', 'TABLE_ALREADY_PAID');
      }
      if (current.status === 'free') {
        throw new ConflictError('Aucune note ouverte sur cette table.', 'NO_OPEN_SESSION');
      }
      if (!current.activeSessionId) {
        throw new ConflictError('Aucune note ouverte sur cette table.', 'NO_OPEN_SESSION');
      }
      await tableRepository.updateSession(tx, current.activeSessionId, { status: 'bill_requested' });
      return tableRepository.updateTable(tx, table.id, { status: 'bill_requested' });
    });

    emitTableUpdated(restaurant.id, slug, { tableNumber, status: 'bill_requested' });
    return updated;
  }

  async releaseTable(slug: string, tableNumber: number) {
    const restaurant = await requireRestaurant(slug);
    const table = await tableRepository.findByNumber(restaurant.id, tableNumber);
    if (!table) throw new NotFoundError('Table introuvable.', 'TABLE_NOT_FOUND');

    const updated = await prisma.$transaction(async (tx) => {
      await tableRepository.lockTable(tx, table.id);
      const current = await tx.qrestoTable.findUniqueOrThrow({ where: { id: table.id } });
      if (current.status !== 'paid') {
        throw new ConflictError('Seule une table payée peut être libérée.', 'TABLE_NOT_PAID');
      }
      if (current.activeSessionId) {
        await tableRepository.updateSession(tx, current.activeSessionId, { closedAt: new Date() });
      }
      return tableRepository.updateTable(tx, table.id, { status: 'free', activeSessionId: null });
    });

    emitTableUpdated(restaurant.id, slug, { tableNumber, status: 'free' });
    return updated;
  }

  async createTable(slug: string, data: CreateTableDTO) {
    const restaurant = await requireRestaurant(slug);
    const existing = await tableRepository.findByNumber(restaurant.id, data.tableNumber);
    if (existing) throw new ConflictError(`La table ${data.tableNumber} existe déjà.`, 'TABLE_NUMBER_TAKEN');
    const table = await tableRepository.createTable(restaurant.id, data.tableNumber);
    emitTableUpdated(restaurant.id, slug, { tableNumber: data.tableNumber });
    return table;
  }

  async updateTableNumber(slug: string, tableId: string, data: UpdateTableNumberDTO) {
    const restaurant = await requireRestaurant(slug);
    const table = await tableRepository.findById(restaurant.id, tableId);
    if (!table) throw new NotFoundError('Table introuvable.', 'TABLE_NOT_FOUND');

    // Même verrou que pour une commande : le statut « libre » relu avant
    // l'écriture doit être celui relu SOUS verrou, jamais celui lu avant —
    // une commande concurrente qui occupe la table entre les deux rendrait
    // la renumérotation incohérente avec la session qui vient de s'ouvrir.
    const updated = await prisma.$transaction(async (tx) => {
      await tableRepository.lockTable(tx, tableId);
      const current = await tx.qrestoTable.findUniqueOrThrow({ where: { id: tableId } });
      if (current.status !== 'free') {
        throw new ConflictError(
          'Impossible de renuméroter une table ayant une session active.',
          'TABLE_HAS_ACTIVE_SESSION'
        );
      }
      const existing = await tx.qrestoTable.findUnique({
        where: { restaurantId_tableNumber: { restaurantId: restaurant.id, tableNumber: data.tableNumber } },
      });
      if (existing && existing.id !== tableId) {
        throw new ConflictError(`La table ${data.tableNumber} existe déjà.`, 'TABLE_NUMBER_TAKEN');
      }
      return tableRepository.updateTable(tx, tableId, { tableNumber: data.tableNumber });
    });

    emitTableUpdated(restaurant.id, slug, { tableId, tableNumber: data.tableNumber });
    return updated;
  }

  async deleteTable(slug: string, tableNumber: number) {
    const restaurant = await requireRestaurant(slug);
    const table = await tableRepository.findByNumber(restaurant.id, tableNumber);
    if (!table) throw new NotFoundError('Table introuvable.', 'TABLE_NOT_FOUND');

    await prisma.$transaction(async (tx) => {
      await tableRepository.lockTable(tx, table.id);
      const current = await tx.qrestoTable.findUniqueOrThrow({ where: { id: table.id } });
      if (current.status !== 'free') {
        throw new ConflictError(
          'Impossible de supprimer une table ayant une session active.',
          'TABLE_HAS_ACTIVE_SESSION'
        );
      }
      await tx.qrestoTable.delete({ where: { id: table.id } });
    });

    emitTableUpdated(restaurant.id, slug, { tableNumber });
  }
}

export default new QrestoTableService();
