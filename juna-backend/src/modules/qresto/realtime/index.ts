import { IncomingMessage } from 'http';
import type { Server as HttpServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import prisma from '@/config/database';
import { verifyQrestoAccessToken } from '../utils/qresto-jwt.util';

export type QrestoRealtimeEventType =
  | 'menu.updated'
  | 'table.updated'
  | 'order.created'
  | 'order.updated'
  | 'payment.completed'
  | 'staff.updated';

export interface QrestoRealtimeEvent {
  type: QrestoRealtimeEventType;
  restaurantSlug: string;
  timestamp: string;
  payload: Record<string, unknown>;
}

interface Connection {
  socket: WebSocket;
  restaurantId: string;
  restaurantSlug: string;
  // Connexion publique (scan QR) : limitée à sa propre table. Connexion
  // personnel authentifiée : reçoit tout, sauf staff.updated hors admin.
  isStaff: boolean;
  role?: string;
  tableNumber?: number;
  // Conservé pour revalider périodiquement une connexion déjà ouverte :
  // l'authentification à l'ouverture ne suffit pas, un compte désactivé ou un
  // token expiré après coup doit aussi couper une connexion déjà établie.
  staffToken?: string;
}

const REVALIDATE_INTERVAL_MS = 60000;

const connectionsByRestaurant = new Map<string, Set<Connection>>();

function parseQuery(req: IncomingMessage): URLSearchParams {
  const url = new URL(req.url ?? '', 'http://localhost');
  return url.searchParams;
}

// Numéro de table devinable : un client public ne reçoit jamais les
// événements d'une autre table, ni les mises à jour du personnel.
function shouldDeliver(conn: Connection, event: QrestoRealtimeEvent): boolean {
  if (event.type === 'menu.updated') return true;
  if (event.type === 'staff.updated') return conn.isStaff && conn.role === 'admin';
  if (conn.isStaff) return true;
  const tableNumber = event.payload.tableNumber;
  return typeof tableNumber === 'number' && tableNumber === conn.tableNumber;
}

export function broadcastQresto(restaurantId: string, event: QrestoRealtimeEvent) {
  const set = connectionsByRestaurant.get(restaurantId);
  if (!set) return;
  const data = JSON.stringify(event);
  for (const conn of set) {
    if (conn.socket.readyState !== WebSocket.OPEN) continue;
    if (!shouldDeliver(conn, event)) continue;
    conn.socket.send(data);
  }
}

// Une authentification valide à l'ouverture ne suffit pas : une désactivation
// de compte ou l'expiration du token après coup doivent aussi couper une
// connexion déjà établie, pas seulement bloquer les nouvelles.
async function revalidateStaffConnections() {
  for (const set of connectionsByRestaurant.values()) {
    for (const conn of set) {
      if (!conn.isStaff || !conn.staffToken) continue;
      let stillValid = false;
      try {
        const payload = verifyQrestoAccessToken(conn.staffToken);
        const staff = await prisma.qrestoStaffAccount.findUnique({ where: { id: payload.staffId } });
        stillValid = !!staff && staff.active && staff.restaurantId === conn.restaurantId;
      } catch {
        stillValid = false;
      }
      if (!stillValid) {
        conn.socket.close(4001, 'Session invalide ou compte désactivé');
        set.delete(conn);
      }
    }
  }
}

export function attachQrestoRealtime(server: HttpServer) {
  const wss = new WebSocketServer({ server, path: '/api/v1/qresto/ws' });
  const revalidateInterval = setInterval(() => {
    revalidateStaffConnections().catch(() => {});
  }, REVALIDATE_INTERVAL_MS);
  revalidateInterval.unref();
  wss.on('close', () => clearInterval(revalidateInterval));

  wss.on('connection', async (socket, req) => {
    try {
      const params = parseQuery(req);
      const slug = params.get('restaurantSlug');
      const token = params.get('token');
      const tableNumberRaw = params.get('tableNumber');

      if (!slug) {
        socket.close(1008, 'restaurantSlug requis');
        return;
      }
      const restaurant = await prisma.qrestoRestaurant.findUnique({ where: { slug } });
      if (!restaurant) {
        socket.close(1008, 'Restaurant introuvable');
        return;
      }

      let isStaff = false;
      let role: string | undefined;
      if (token) {
        try {
          const payload = verifyQrestoAccessToken(token);
          const staff = await prisma.qrestoStaffAccount.findUnique({ where: { id: payload.staffId } });
          if (staff && staff.active && staff.restaurantId === restaurant.id) {
            isStaff = true;
            role = staff.role;
          }
        } catch {
          // Token invalide : on retombe sur une connexion publique non authentifiée.
        }
      }

      const tableNumber = tableNumberRaw ? Number(tableNumberRaw) : undefined;
      const conn: Connection = {
        socket,
        restaurantId: restaurant.id,
        restaurantSlug: restaurant.slug,
        isStaff,
        role,
        tableNumber: Number.isFinite(tableNumber) ? tableNumber : undefined,
        staffToken: isStaff ? token ?? undefined : undefined,
      };

      let set = connectionsByRestaurant.get(restaurant.id);
      if (!set) {
        set = new Set();
        connectionsByRestaurant.set(restaurant.id, set);
      }
      set.add(conn);

      socket.on('close', () => {
        set?.delete(conn);
      });
    } catch {
      socket.close(1011, 'Erreur serveur');
    }
  });

  return wss;
}
