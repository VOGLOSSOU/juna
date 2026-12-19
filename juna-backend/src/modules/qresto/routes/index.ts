import { Router } from 'express';
import { uploadMiddleware } from '@/middlewares/upload.middleware';
import { authRateLimiter, qrestoRateLimiter } from '@/middlewares/rateLimiter.middleware';
import { handled, qrestoErrorHandler } from '../utils/http.util';
import { qrestoAuthenticate, requireQrestoRole } from '../middlewares/qresto-auth.middleware';
import {
  validateQrestoBody,
  validateQrestoQuery,
  validateQrestoParams,
} from '../middlewares/qresto-validation.middleware';

import authController from '../controllers/auth.controller';
import menuController from '../controllers/menu.controller';
import tableController from '../controllers/table.controller';
import orderController from '../controllers/order.controller';
import paymentController from '../controllers/payment.controller';
import staffController from '../controllers/staff.controller';
import uploadController from '../controllers/upload.controller';

import { qrestoLoginSchema, qrestoRegisterSchema } from '../validators/auth.validator';
import { slugParamSchema, tableNumberParamSchema } from '../validators/common.validator';
import {
  createCategorySchema,
  updateCategorySchema,
  createDishSchema,
  updateDishSchema,
  toggleDishAvailabilitySchema,
  categoryIdParamSchema,
  dishIdParamSchema,
} from '../validators/menu.validator';
import {
  createTableSchema,
  updateTableNumberSchema,
  tableIdParamSchema,
} from '../validators/table.validator';
import {
  createOrderSchema,
  updateOrderStatusSchema,
  cancelOrderSchema,
  orderIdParamSchema,
} from '../validators/order.validator';
import {
  feexPayPaymentSchema,
  counterPaymentSchema,
  dailyPaymentsQuerySchema,
  sessionIdParamSchema,
} from '../validators/payment.validator';
import {
  createStaffSchema,
  updateStaffSchema,
  staffIdParamSchema,
} from '../validators/staff.validator';

const router = Router();
const STAFF_ROLES = ['kitchen', 'staff', 'admin'] as const;

router.use(qrestoRateLimiter);

// --- Auth ---
router.post('/auth/login', authRateLimiter, validateQrestoBody(qrestoLoginSchema), handled((req, res) => authController.login(req, res)));
// Inscription publique : même limiteur que /auth/login (5 req/15min par IP)
// pour éviter la création en masse de faux restaurants.
router.post('/auth/register', authRateLimiter, validateQrestoBody(qrestoRegisterSchema), handled((req, res) => authController.register(req, res)));
router.post('/auth/logout', qrestoAuthenticate, handled((req, res) => authController.logout(req, res)));
router.get('/auth/session', qrestoAuthenticate, handled((req, res) => authController.getSession(req, res)));

// --- Menu (public lecture, admin écriture) ---
router.get('/restaurants/:slug', validateQrestoParams(slugParamSchema), handled((req, res) => menuController.getRestaurant(req, res)));
router.get('/restaurants/:slug/categories', validateQrestoParams(slugParamSchema), handled((req, res) => menuController.getCategories(req, res)));
router.post(
  '/restaurants/:slug/categories',
  validateQrestoParams(slugParamSchema),
  qrestoAuthenticate,
  requireQrestoRole('admin'),
  validateQrestoBody(createCategorySchema),
  handled((req, res) => menuController.createCategory(req, res))
);
router.patch(
  '/restaurants/:slug/categories/:categoryId',
  validateQrestoParams(categoryIdParamSchema),
  qrestoAuthenticate,
  requireQrestoRole('admin'),
  validateQrestoBody(updateCategorySchema),
  handled((req, res) => menuController.updateCategory(req, res))
);
router.delete(
  '/restaurants/:slug/categories/:categoryId',
  validateQrestoParams(categoryIdParamSchema),
  qrestoAuthenticate,
  requireQrestoRole('admin'),
  handled((req, res) => menuController.deleteCategory(req, res))
);

router.get('/restaurants/:slug/dishes', validateQrestoParams(slugParamSchema), handled((req, res) => menuController.getDishes(req, res)));
router.post(
  '/restaurants/:slug/dishes',
  validateQrestoParams(slugParamSchema),
  qrestoAuthenticate,
  requireQrestoRole('admin'),
  validateQrestoBody(createDishSchema),
  handled((req, res) => menuController.createDish(req, res))
);
router.patch(
  '/restaurants/:slug/dishes/:dishId',
  validateQrestoParams(dishIdParamSchema),
  qrestoAuthenticate,
  requireQrestoRole('admin'),
  validateQrestoBody(updateDishSchema),
  handled((req, res) => menuController.updateDish(req, res))
);
router.patch(
  '/restaurants/:slug/dishes/:dishId/availability',
  validateQrestoParams(dishIdParamSchema),
  qrestoAuthenticate,
  requireQrestoRole('admin'),
  validateQrestoBody(toggleDishAvailabilitySchema),
  handled((req, res) => menuController.toggleDishAvailability(req, res))
);
router.delete(
  '/restaurants/:slug/dishes/:dishId',
  validateQrestoParams(dishIdParamSchema),
  qrestoAuthenticate,
  requireQrestoRole('admin'),
  handled((req, res) => menuController.deleteDish(req, res))
);

router.post(
  '/uploads/dishes',
  qrestoAuthenticate,
  requireQrestoRole('admin'),
  uploadMiddleware.single('file'),
  handled(async (req, res) => uploadController.uploadDishImage(req, res))
);

// --- Tables & sessions ---
router.get(
  '/restaurants/:slug/tables',
  validateQrestoParams(slugParamSchema),
  qrestoAuthenticate,
  requireQrestoRole('staff', 'admin'),
  handled((req, res) => tableController.listTables(req, res))
);
router.get(
  '/restaurants/:slug/tables/:tableNumber',
  validateQrestoParams(tableNumberParamSchema),
  handled((req, res) => tableController.getTable(req, res))
);
router.get(
  '/restaurants/:slug/tables/:tableNumber/session',
  validateQrestoParams(tableNumberParamSchema),
  handled((req, res) => tableController.getActiveSession(req, res))
);
router.post(
  '/restaurants/:slug/tables/:tableNumber/request-bill',
  validateQrestoParams(tableNumberParamSchema),
  handled((req, res) => tableController.requestBill(req, res))
);
router.post(
  '/restaurants/:slug/tables/:tableNumber/release',
  validateQrestoParams(tableNumberParamSchema),
  qrestoAuthenticate,
  requireQrestoRole('staff', 'admin'),
  handled((req, res) => tableController.releaseTable(req, res))
);
router.post(
  '/restaurants/:slug/tables',
  validateQrestoParams(slugParamSchema),
  qrestoAuthenticate,
  requireQrestoRole('admin'),
  validateQrestoBody(createTableSchema),
  handled((req, res) => tableController.createTable(req, res))
);
router.patch(
  '/restaurants/:slug/tables/:tableId',
  validateQrestoParams(tableIdParamSchema),
  qrestoAuthenticate,
  requireQrestoRole('admin'),
  validateQrestoBody(updateTableNumberSchema),
  handled((req, res) => tableController.updateTableNumber(req, res))
);
router.delete(
  '/restaurants/:slug/tables/:tableNumber',
  validateQrestoParams(tableNumberParamSchema),
  qrestoAuthenticate,
  requireQrestoRole('admin'),
  handled((req, res) => tableController.deleteTable(req, res))
);

// --- Commandes ---
router.get(
  '/restaurants/:slug/orders/active',
  validateQrestoParams(slugParamSchema),
  qrestoAuthenticate,
  requireQrestoRole(...STAFF_ROLES),
  handled((req, res) => orderController.getActiveOrders(req, res))
);
// Toutes les commandes des tables actuellement occupées, en un seul appel —
// remplace un appel par table côté salle (voir StaffRoomPage), qui épuisait
// vite la limite de requêtes avec plusieurs tables occupées.
router.get(
  '/restaurants/:slug/orders',
  validateQrestoParams(slugParamSchema),
  qrestoAuthenticate,
  requireQrestoRole(...STAFF_ROLES),
  handled((req, res) => orderController.getOrdersForOpenSessions(req, res))
);
router.get(
  '/restaurants/:slug/tables/:tableNumber/orders',
  validateQrestoParams(tableNumberParamSchema),
  handled((req, res) => orderController.getOrdersForTable(req, res))
);
router.post(
  '/restaurants/:slug/tables/:tableNumber/orders',
  validateQrestoParams(tableNumberParamSchema),
  validateQrestoBody(createOrderSchema),
  handled((req, res) => orderController.createOrder(req, res))
);
router.patch(
  '/restaurants/:slug/orders/:orderId/status',
  validateQrestoParams(orderIdParamSchema),
  qrestoAuthenticate,
  requireQrestoRole(...STAFF_ROLES),
  validateQrestoBody(updateOrderStatusSchema),
  handled((req, res) => orderController.updateOrderStatus(req, res))
);
router.post(
  '/restaurants/:slug/orders/:orderId/cancel',
  validateQrestoParams(orderIdParamSchema),
  qrestoAuthenticate,
  requireQrestoRole('staff', 'admin'),
  validateQrestoBody(cancelOrderSchema),
  handled((req, res) => orderController.cancelOrder(req, res))
);

// --- Paiements ---
router.get(
  '/restaurants/:slug/sessions/:sessionId/payment-status',
  validateQrestoParams(sessionIdParamSchema),
  handled((req, res) => paymentController.getSessionPaymentStatus(req, res))
);
router.post(
  '/restaurants/:slug/tables/:tableNumber/payments/feexpay',
  validateQrestoParams(tableNumberParamSchema),
  validateQrestoBody(feexPayPaymentSchema),
  handled((req, res) => paymentController.payWithFeexPay(req, res))
);
router.post(
  '/restaurants/:slug/tables/:tableNumber/payments/counter',
  validateQrestoParams(tableNumberParamSchema),
  qrestoAuthenticate,
  requireQrestoRole('staff', 'admin'),
  validateQrestoBody(counterPaymentSchema),
  handled((req, res) => paymentController.markPaidAtCounter(req, res))
);
router.get(
  '/restaurants/:slug/payments/daily',
  validateQrestoParams(slugParamSchema),
  qrestoAuthenticate,
  requireQrestoRole('admin'),
  validateQrestoQuery(dailyPaymentsQuerySchema),
  handled((req, res) => paymentController.getDailyPayments(req, res))
);
router.get(
  '/restaurants/:slug/sessions/:sessionId/receipt',
  validateQrestoParams(sessionIdParamSchema),
  handled((req, res) => paymentController.getReceiptForSession(req, res))
);

// --- Personnel ---
router.get(
  '/restaurants/:slug/staff',
  validateQrestoParams(slugParamSchema),
  qrestoAuthenticate,
  requireQrestoRole('admin'),
  handled((req, res) => staffController.listStaff(req, res))
);
router.post(
  '/restaurants/:slug/staff',
  validateQrestoParams(slugParamSchema),
  qrestoAuthenticate,
  requireQrestoRole('admin'),
  validateQrestoBody(createStaffSchema),
  handled((req, res) => staffController.createStaff(req, res))
);
router.patch(
  '/restaurants/:slug/staff/:staffId',
  validateQrestoParams(staffIdParamSchema),
  qrestoAuthenticate,
  requireQrestoRole('admin'),
  validateQrestoBody(updateStaffSchema),
  handled((req, res) => staffController.updateStaff(req, res))
);
router.patch(
  '/restaurants/:slug/staff/:staffId/toggle-active',
  validateQrestoParams(staffIdParamSchema),
  qrestoAuthenticate,
  requireQrestoRole('admin'),
  handled((req, res) => staffController.toggleActive(req, res))
);

// --- Santé ---
router.get('/health', (_req, res) => res.status(200).json({ status: 'ok' }));

// Erreurs QResto : format { message, code, fieldErrors } — jamais l'enveloppe
// { success, data, error } du reste de l'API. Doit rester le dernier middleware.
router.use(qrestoErrorHandler);

export default router;
