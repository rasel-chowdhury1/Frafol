import { Router } from 'express';
import auth from '../../middleware/auth';
import { USER_ROLE } from '../user/user.constants';
import { stripeConnectController } from './stripeConnect.controller';

// POST /webhook is NOT here: it needs the raw body and is registered in app.ts before express.json().

const CREATOR_ROLES = [
  USER_ROLE.PHOTOGRAPHER,
  USER_ROLE.VIDEOGRAPHER,
  USER_ROLE.BOTH,
  USER_ROLE.COMPANY,
];

const router = Router();

router
  .post(
    '/onboarding',
    auth(...CREATOR_ROLES),
    stripeConnectController.startOnboarding,
  )
  .post(
    '/dashboard-link',
    auth(...CREATOR_ROLES),
    stripeConnectController.createDashboardLink,
  )
  .get('/status', auth(...CREATOR_ROLES), stripeConnectController.getMyStatus)
  // Stripe's refresh_url: a browser redirect without our Authorization header,
  // authenticated by the signed `state` query param instead
  .get('/refresh', stripeConnectController.refreshOnboarding)
  .get(
    '/admin/users/:userId',
    auth(USER_ROLE.ADMIN, USER_ROLE.SUPER_ADMIN),
    stripeConnectController.getUserStripeStatus,
  );

export const StripeConnectRoutes = router;
