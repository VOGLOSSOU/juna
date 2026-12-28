import { Router } from 'express';
import favoriteRoutes from './favorite.routes';
import authRoutes from './auth.routes';
import userRoutes from './user.routes';
import providerRoutes from './provider.routes';
import adminRoutes from './admin.routes';
import mealRoutes from './meal.routes';
import subscriptionRoutes from './subscription.routes';
import reviewRoutes from './review.routes';
import orderRoutes from './order.routes';
import uploadRoutes from './upload.routes';
import geographyRoutes from './geography.routes';
import homeRoutes from './home.routes';
import paymentRoutes from './payment.routes';
import activeSubscriptionRoutes from './active-subscription.routes';
import subscriptionProposalRoutes from './subscription-proposal.routes';
import junaRoutes from './juna.routes';
import bonPlanRoutes from './bon-plan.routes';
// Import des autres routes ici plus tard
// import proposalRoutes from './proposal.routes';
import ticketRoutes from './ticket.routes';
import notificationRoutes from './notification.routes';
// import referralRoutes from './referral.routes';
import qrestoRoutes from '@/modules/qresto/routes';

const router = Router();

// Monter les routes
router.use('/auth', authRoutes);
router.use('/favorites', favoriteRoutes);
router.use('/users', userRoutes);
router.use('/providers', providerRoutes);
router.use('/admin', adminRoutes);
router.use('/meals', mealRoutes);
router.use('/subscriptions', subscriptionRoutes);
router.use('/reviews', reviewRoutes);
router.use('/orders', orderRoutes);
router.use('/upload', uploadRoutes);
router.use('/', geographyRoutes);
router.use('/', homeRoutes);
router.use('/payments', paymentRoutes);
router.use('/active-subscriptions', activeSubscriptionRoutes);
router.use('/subscription-proposals', subscriptionProposalRoutes);
router.use('/juna', junaRoutes);
router.use('/bons-plans', bonPlanRoutes);

// Plus tard, ajouter les autres routes
// router.use('/proposals', proposalRoutes);
router.use('/tickets', ticketRoutes);
router.use('/notifications', notificationRoutes);
// router.use('/referrals', referralRoutes);

// Module QResto (commande à table par QR code) : domaine et routes séparés
// de Juna Eats. Son propre préfixe évite toute collision (ex. /auth/login)
// avec les routes existantes. Le futur adaptateur front QResto devra
// préfixer ses appels par /qresto en plus de VITE_API_BASE_URL.
router.use('/qresto', qrestoRoutes);

export default router;
