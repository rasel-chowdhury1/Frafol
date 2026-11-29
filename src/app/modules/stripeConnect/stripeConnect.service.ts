import Stripe from 'stripe';
import httpStatus from 'http-status';
import { Types } from 'mongoose';
import config from '../../config';
import AppError from '../../error/AppError';
import { logger } from '../../utils/logger';
import { stripe } from '../payment/payment.utils';
import { User } from '../user/user.model';
import { STRIPE_CONNECT_USER_FIELDS } from '../user/user.constants';
import { StripeWebhookEvent } from './stripeConnect.model';
import {
  accountStateFromStripe,
  appendQueryParam,
  CONNECT_ELIGIBLE_ROLES,
  createRefreshState,
  pickStripeConnectFields,
  ROLES_REQUIRING_ADMIN_VERIFICATION,
  verifyRefreshState,
} from './stripeConnect.utils';

const CONNECT_ACCOUNT_COUNTRY = 'SK';

/**
 * Runs a Stripe call. Stripe errors are logged with type/code/request id only (never the full
 * object, which can echo URLs or account data) and turned into an AppError.
 */
const callStripe = async <T>(
  action: string,
  fn: () => Promise<T>,
  clientError?: { type: string; status: number; message: string },
): Promise<T> => {
  try {
    return await fn();
  } catch (err: any) {
    if (err instanceof AppError) throw err;
    logger.error(
      `Stripe Connect: ${action} failed (type=${err?.type}, code=${err?.code}, param=${err?.param}, requestId=${err?.requestId}): ${err?.message}`,
    );
    if (clientError && err?.type === clientError.type) {
      throw new AppError(clientError.status, clientError.message);
    }
    // Stripe's message explains configuration problems; show it outside production only
    throw new AppError(
      httpStatus.BAD_GATEWAY,
      config.NODE_ENV === 'production'
        ? `Stripe request failed: ${action}`
        : `Stripe request failed: ${action}: ${err?.message}`,
    );
  }
};

/**
 * Stripe service agreement for new accounts. A platform outside Slovakia (e.g. a US test
 * platform) may only create SK accounts as cross-border "recipient" accounts (transfers only,
 * which is all Frafol needs). A Slovak platform uses the default "full" agreement.
 * The platform country is read from Stripe once and cached.
 */
let platformCountryPromise: Promise<string | null> | null = null;
const getServiceAgreement = async (): Promise<'full' | 'recipient'> => {
  if (!platformCountryPromise) {
    platformCountryPromise = stripe.accounts
      .retrieve()
      .then((platform) => platform.country || null)
      .catch((err: any) => {
        platformCountryPromise = null; // retry on the next request
        logger.error(
          `Stripe Connect: could not read platform country (type=${err?.type}): ${err?.message}`,
        );
        return null;
      });
  }
  const platformCountry = await platformCountryPromise;
  return platformCountry && platformCountry !== CONNECT_ACCOUNT_COUNTRY ? 'recipient' : 'full';
};

/** Loads the user and checks they may receive payouts. */
const getEligibleCreator = async (userId: string) => {

  if (!Types.ObjectId.isValid(userId)) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Invalid user id');
  }

  const user = await User.findById(userId).select(
    `email role adminVerified isBlocked ${STRIPE_CONNECT_USER_FIELDS}`,
  );
  if (!user) throw new AppError(httpStatus.NOT_FOUND, 'Používateľ sa nenašiel');

  if (user.isBlocked) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      'Blocked accounts cannot set up payouts',
    );
  }
  if (!CONNECT_ELIGIBLE_ROLES.includes(user.role)) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      'Only photographers, videographers and companies can set up payouts',
    );
  }
  if (
    ROLES_REQUIRING_ADMIN_VERIFICATION.includes(user.role) &&
    user.adminVerified !== 'verified'
  ) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      'Your profile must be verified by an admin before you can set up payouts',
    );
  }

  return user;
};

/**
 * Returns the user's Express account id, creating the account only if none is saved.
 *
 * Concurrency: the Stripe idempotency key makes parallel requests for the same user get the SAME
 * account back from Stripe, and the conditional update (`stripeAccountId: null`) lets exactly one
 * request save it. If a request still ends up holding a different, unsaved account it is deleted.
 */
const ensureExpressAccount = async (user: {
  _id: any;
  email: string;
  stripeAccountId?: string | null;
}): Promise<string> => {

  console.log("_id email stripeAccountId =>>> ", user)
  if (user.stripeAccountId) return user.stripeAccountId;

  const userId = String(user._id);
  const serviceAgreement = await getServiceAgreement();
  const account = await callStripe('create Express account', () =>
    stripe.accounts.create(
      {
        type: 'express',
        country: CONNECT_ACCOUNT_COUNTRY,
        email: user.email,
        capabilities: { transfers: { requested: true } },
        metadata: { userId },
        ...(serviceAgreement === 'recipient'
          ? { tos_acceptance: { service_agreement: 'recipient' as const } }
          : {}),
      },
      // agreement is part of the key: Stripe rejects a reused key with different params
      { idempotencyKey: `frafol-connect-accountV3-${userId}-${serviceAgreement}` },
    ),
  );

  const saved = await User.findOneAndUpdate(
    { _id: user._id, stripeAccountId: null },
    {
      $set: { stripeAccountId: account.id, ...accountStateFromStripe(account) },
    },
    { new: true },
  ).select(STRIPE_CONNECT_USER_FIELDS);
  if (saved) {
    logger.info(
      `Stripe Connect: Express account ${account.id} created for user ${userId}`,
    );
    return account.id;
  }

  // another request saved an account first
  const current = await User.findById(user._id).select('+stripeAccountId');
  const currentId = current?.stripeAccountId;
  if (!currentId) {
    throw new AppError(
      httpStatus.INTERNAL_SERVER_ERROR,
      'Could not save the Stripe account',
    );
  }
  if (currentId !== account.id) {
    logger.warn(
      `Stripe Connect: user ${userId} already has ${currentId}; deleting duplicate ${account.id}`,
    );
    await stripe.accounts
      .del(account.id)
      .catch((err: any) =>
        logger.error(
          `Stripe Connect: could not delete duplicate account ${account.id} (code=${err?.code})`,
        ),
      );
  }
  return currentId;
};

const getRefreshBaseUrl = () => {
  if (config.stripe_connect.refresh_url)
    return config.stripe_connect.refresh_url;
  if (config.BACKEND_URL) {
    return `${config.BACKEND_URL.replace(/\/+$/, '')}/api/v1/stripe-connect/refresh`;
  }
  return null;
};

/** A fresh, single-use Stripe-hosted onboarding link. The URL is returned, never stored or logged. */
const createOnboardingLink = async (
  userId: string,
  stripeAccountId: string,
) => {
  const returnUrl = config.stripe_connect.return_url;
  const refreshBase = getRefreshBaseUrl();
  if (!returnUrl || !refreshBase) {
    logger.error(
      'Stripe Connect: STRIPE_CONNECT_RETURN_URL / refresh URL is not configured',
    );
    throw new AppError(
      httpStatus.INTERNAL_SERVER_ERROR,
      'Stripe Connect is not configured',
    );
  }

  const link = await callStripe('create onboarding link', () =>
    stripe.accountLinks.create({
      account: stripeAccountId,
      refresh_url: appendQueryParam(
        refreshBase,
        'state',
        createRefreshState(userId, stripeAccountId),
      ),
      return_url: returnUrl,
      type: 'account_onboarding',
    }),
  );

  return { url: link.url, expiresAt: new Date(link.expires_at * 1000) };
};

// ── creator endpoints ────────────────────────────────────────────────────────

/** POST /onboarding: create (or reuse) the Express account and return an onboarding link. */
const startOnboarding = async (userId: string) => {
  const user = await getEligibleCreator(userId);

  const stripeAccountId = await ensureExpressAccount(user);
  const link = await createOnboardingLink(userId, stripeAccountId);

  return { url: link.url, expiresAt: link.expiresAt, stripeAccountId };
};

/**
 * GET /refresh: Stripe's refresh_url. Authenticated by the signed `state` param, never creates
 * an account, and only for the account the state was issued for.
 */
const refreshOnboarding = async (state: unknown) => {
  const verified = verifyRefreshState(state);
  if (!verified) {
    throw new AppError(
      httpStatus.UNAUTHORIZED,
      'Onboarding link expired. Start onboarding again.',
    );
  }

  const user = await getEligibleCreator(verified.userId);
  if (
    !user.stripeAccountId ||
    user.stripeAccountId !== verified.stripeAccountId
  ) {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      'No matching Stripe account. Start onboarding again.',
    );
  }

  const link = await createOnboardingLink(
    verified.userId,
    user.stripeAccountId,
  );
  return link.url;
};

/**
 * POST /dashboard-link: one-time login link to the Stripe Express Dashboard, where a creator who
 * finished onboarding updates bank details. Reuses the existing account (Express accounts do not
 * support `account_update` account links).
 */
const createDashboardLink = async (userId: string) => {
  const user = await getEligibleCreator(userId);
  if (!user.stripeAccountId) {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      'No Stripe account yet. Start onboarding first.',
    );
  }

  const accountId = user.stripeAccountId;
  const loginLink = await callStripe(
    'create Express Dashboard login link',
    () => stripe.accounts.createLoginLink(accountId),
    {
      type: 'StripeInvalidRequestError',
      status: httpStatus.BAD_REQUEST,
      message: 'Finish Stripe onboarding before opening the Stripe Dashboard',
    },
  );

  return { url: loginLink.url };
};

/** GET /status: the caller's own Connect fields, exactly as stored. */
const getMyStatus = async (userId: string) => {
  const user = await User.findById(userId)
    .select(STRIPE_CONNECT_USER_FIELDS)
    .lean();
  if (!user) throw new AppError(httpStatus.NOT_FOUND, 'Používateľ sa nenašiel');
  return pickStripeConnectFields(user);
};

// ── admin ────────────────────────────────────────────────────────────────────

/** GET /admin/users/:userId: a creator's Connect fields for the admin payout workflow. */
const getUserStripeStatusForAdmin = async (userId: string) => {
  if (!Types.ObjectId.isValid(userId)) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Invalid user id');
  }
  const user = await User.findById(userId)
    .select(
      `name sureName companyName email role ${STRIPE_CONNECT_USER_FIELDS}`,
    )
    .lean();
  if (!user) throw new AppError(httpStatus.NOT_FOUND, 'Používateľ sa nenašiel');

  return {
    _id: user._id,
    name: user.name,
    sureName: user.sureName,
    companyName: user.companyName,
    email: user.email,
    role: user.role,
    ...pickStripeConnectFields(user),
  };
};

// ── webhook ──────────────────────────────────────────────────────────────────

/** Writes Stripe's current account state onto the owning user. Returns false if no user owns it. */
const applyAccountState = async (account: Stripe.Account): Promise<boolean> => {
  const updated = await User.findOneAndUpdate(
    { stripeAccountId: account.id },
    { $set: accountStateFromStripe(account) },
    { new: true },
  ).select('_id');
  return Boolean(updated);
};

const markEventProcessed = async (event: Stripe.Event) => {
  try {
    await StripeWebhookEvent.create({ eventId: event.id, type: event.type });
  } catch (err: any) {
    if (err?.code !== 11000) throw err; // already recorded by a parallel delivery
  }
};

/**
 * POST /webhook (raw body). Verifies the signature, ignores everything except `account.updated`,
 * skips events already processed, and throws (so Stripe retries) if the database write fails.
 */
const handleWebhookEvent = async (
  rawBody: unknown,
  signature: string | undefined,
) => {
  const secret = config.stripe_connect.webhook_secret;
  if (!secret) {
    logger.error(
      'Stripe Connect: STRIPE_CONNECT_WEBHOOK_SECRET is not configured',
    );
    throw new AppError(
      httpStatus.INTERNAL_SERVER_ERROR,
      'Webhook is not configured',
    );
  }
  if (!Buffer.isBuffer(rawBody)) {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      'Webhook body must be the raw request body',
    );
  }
  if (!signature)
    throw new AppError(httpStatus.BAD_REQUEST, 'Missing Stripe signature');

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, signature, secret);
  } catch {
    throw new AppError(httpStatus.BAD_REQUEST, 'Invalid Stripe signature');
  }

  if (event.type !== 'account.updated') return { handled: false };

  if (await StripeWebhookEvent.exists({ eventId: event.id })) {
    return { handled: true, duplicate: true };
  }

  // Events can arrive out of order, so store Stripe's CURRENT state, not the event's snapshot.
  const accountId = (event.data.object as Stripe.Account).id;
  const account = await callStripe('retrieve account', () =>
    stripe.accounts.retrieve(accountId),
  );

  const updated = await applyAccountState(account);
  if (!updated) {
    // Our own account whose id is not saved yet (the event beat the save in ensureExpressAccount):
    // fail so Stripe retries. Anything else is not ours to track.
    if (account.metadata?.userId) {
      throw new AppError(
        httpStatus.CONFLICT,
        'Stripe account is not linked to a user yet',
      );
    }
    logger.warn(
      `Stripe Connect: account.updated for unknown account ${account.id}`,
    );
  }

  await markEventProcessed(event);
  return { handled: true, duplicate: false };
};

export const stripeConnectService = {
  startOnboarding,
  refreshOnboarding,
  createDashboardLink,
  getMyStatus,
  getUserStripeStatusForAdmin,
  handleWebhookEvent,
};
