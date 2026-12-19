import { QrestoOrderStatus, QrestoTableStatus } from '@prisma/client';

// Portage direct de QResto/src/domain/stateMachine.ts (frontend) : même règles,
// même noms. Reste la source de vérité métier pour les transitions, côté
// backend comme côté front.

const ALLOWED_ORDER_TRANSITIONS: Record<QrestoOrderStatus, ReadonlyArray<QrestoOrderStatus>> = {
  pending: ['preparing', 'cancelled'],
  preparing: ['ready', 'cancelled'],
  ready: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
};

const ALLOWED_TABLE_TRANSITIONS: Record<QrestoTableStatus, ReadonlyArray<QrestoTableStatus>> = {
  free: ['occupied'],
  occupied: ['bill_requested', 'paid'],
  bill_requested: ['occupied', 'paid'],
  paid: ['free'],
};

export function canTransitionOrderStatus(from: QrestoOrderStatus, to: QrestoOrderStatus): boolean {
  return ALLOWED_ORDER_TRANSITIONS[from].includes(to);
}

export function canTransitionTableStatus(from: QrestoTableStatus, to: QrestoTableStatus): boolean {
  return ALLOWED_TABLE_TRANSITIONS[from].includes(to);
}

export function canCancelOrder(orderStatus: QrestoOrderStatus, tableStatus: QrestoTableStatus): boolean {
  if (tableStatus !== 'occupied' && tableStatus !== 'bill_requested') return false;
  return orderStatus === 'pending' || orderStatus === 'preparing' || orderStatus === 'ready';
}

export function canReleaseTable(tableStatus: QrestoTableStatus): boolean {
  return tableStatus === 'paid';
}

// Statut autorisé par rôle pour la transition d'une commande (miroir du §6.4 du contrat).
const ROLE_TRANSITIONS: Record<string, ReadonlyArray<[QrestoOrderStatus, QrestoOrderStatus]>> = {
  kitchen: [
    ['pending', 'preparing'],
    ['preparing', 'ready'],
  ],
  staff: [['ready', 'completed']],
  admin: [
    ['pending', 'preparing'],
    ['preparing', 'ready'],
    ['ready', 'completed'],
  ],
};

export function canRoleTransitionOrder(
  role: string,
  from: QrestoOrderStatus,
  to: QrestoOrderStatus
): boolean {
  const allowed = ROLE_TRANSITIONS[role] ?? [];
  return allowed.some(([f, t]) => f === from && t === to);
}
