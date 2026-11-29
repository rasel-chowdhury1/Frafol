import Stripe from 'stripe';
import jwt from 'jsonwebtoken';
import config from '../../config';
import {
  STRIPE_ACCOUNT_STATUS,
  TStripeAccountStatus,
  USER_ROLE,
} from '../user/user.constants';

/** Roles that receive money from Frafol and may connect a payout account. */
export const CONNECT_ELIGIBLE_ROLES: string[] = [
  USER_ROLE.PHOTOGRAPHER,
  USER_ROLE.VIDEOGRAPHER,
  USER_ROLE.BOTH,
  USER_ROLE.COMPANY, // gear marketplace sellers
];

/** Professionals must be approved by an admin first; companies are verified at sign-up. */
export const ROLES_REQUIRING_ADMIN_VERIFICATION: string[] = [
  USER_ROLE.PHOTOGRAPHER,
  USER_ROLE.VIDEOGRAPHER,
  USER_ROLE.BOTH,
];

// Disabled reasons that block the account no matter how far onboarding got
const BLOCKING_DISABLED_REASONS = [
  'platform_paused',
  'listed',
  'under_review',
  'other',
];

type TStripeAccountSnapshot = Pick<
  Stripe.Account,
  'details_submitted' | 'payouts_enabled' | 'capabilities' | 'requirements'
>;

/**
 * Maps Stripe's real account state to our status. `details_submitted` alone never means active:
 * Stripe may still be verifying, or may have disabled the account.
 */
export const deriveStripeAccountStatus = (
  account: TStripeAccountSnapshot | null | undefined,
): TStripeAccountStatus => {
  if (!account) return STRIPE_ACCOUNT_STATUS.NOT_CONNECTED;

  const transfersActive = account.capabilities?.transfers === 'active';
  if (account.payouts_enabled && transfersActive)
    return STRIPE_ACCOUNT_STATUS.ACTIVE;

  const disabledReason = account.requirements?.disabled_reason || null;
  if (
    disabledReason &&
    (disabledReason.startsWith('rejected') ||
      BLOCKING_DISABLED_REASONS.includes(disabledReason))
  ) {
    return STRIPE_ACCOUNT_STATUS.RESTRICTED;
  }

  // creator has not finished the onboarding form yet
  if (!account.details_submitted) return STRIPE_ACCOUNT_STATUS.PENDING;

  // onboarding finished, but Stripe needs something before money can move
  const pastDue = account.requirements?.past_due?.length || 0;
  if (
    (disabledReason &&
      disabledReason !== 'requirements.pending_verification') ||
    pastDue > 0
  ) {
    return STRIPE_ACCOUNT_STATUS.RESTRICTED;
  }

  // submitted and waiting for Stripe verification / capability activation
  return STRIPE_ACCOUNT_STATUS.PENDING;
};

/** The User fields stored from a Stripe account object. */
export const accountStateFromStripe = (account: TStripeAccountSnapshot) => ({
  stripeDetailsSubmitted: Boolean(account.details_submitted),
  stripePayoutsEnabled: Boolean(account.payouts_enabled),
  stripeTransfersEnabled: account.capabilities?.transfers === 'active',
  stripeAccountStatus: deriveStripeAccountStatus(account),
});

/** Public shape of a user's Connect state (no other Stripe data is exposed). */
export const pickStripeConnectFields = (
  user: Record<string, any> | null | undefined,
) => ({
  stripeAccountId: user?.stripeAccountId ?? null,
  stripeAccountStatus:
    user?.stripeAccountStatus ?? STRIPE_ACCOUNT_STATUS.NOT_CONNECTED,
  stripeDetailsSubmitted: Boolean(user?.stripeDetailsSubmitted),
  stripePayoutsEnabled: Boolean(user?.stripePayoutsEnabled),
  stripeTransfersEnabled: Boolean(user?.stripeTransfersEnabled),
});

// ── refresh_url state ────────────────────────────────────────────────────────
// Stripe sends the browser to refresh_url without our Authorization header, so the URL carries
// a short-lived signed state. It is signed with a key DERIVED from the access secret, so it can
// never be accepted as an access token by the auth middleware (and vice versa).
const REFRESH_STATE_PURPOSE = 'stripe_connect_refresh';
const REFRESH_STATE_TTL = '30m';

const refreshStateSecret = () => {
  if (!config.jwt_access_secret)
    throw new Error('JWT_ACCESS_SECRET is not configured');
  return `${config.jwt_access_secret}:${REFRESH_STATE_PURPOSE}`;
};

export const createRefreshState = (
  userId: string,
  stripeAccountId: string,
): string =>
  jwt.sign(
    { purpose: REFRESH_STATE_PURPOSE, acct: stripeAccountId },
    refreshStateSecret(),
    {
      subject: String(userId),
      expiresIn: REFRESH_STATE_TTL,
    },
  );

/** Returns null for a missing, expired, tampered or wrong-purpose state. */
export const verifyRefreshState = (
  state: unknown,
): { userId: string; stripeAccountId: string } | null => {
  if (typeof state !== 'string' || !state) return null;
  try {
    const payload = jwt.verify(state, refreshStateSecret()) as jwt.JwtPayload;
    if (
      payload.purpose !== REFRESH_STATE_PURPOSE ||
      !payload.sub ||
      !payload.acct
    )
      return null;
    return {
      userId: String(payload.sub),
      stripeAccountId: String(payload.acct),
    };
  } catch {
    return null;
  }
};

export const appendQueryParam = (
  url: string,
  key: string,
  value: string,
): string => {
  const parsed = new URL(url);
  parsed.searchParams.set(key, value);
  return parsed.toString();
};
