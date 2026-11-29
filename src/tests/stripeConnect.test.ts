/**
 * Stripe Connect (Express) onboarding, status, dashboard link, refresh and the account.updated webhook.
 *
 * Mocked (NOT a real MongoDB and NOT the Stripe API): User comes from the in-memory fake, the
 * webhook-event collection is a Set, and every Stripe call that would hit the network is replaced
 * with mock.method. Webhook signatures are REAL: payloads are signed with Stripe's own test helper
 * and verified by stripe.webhooks.constructEvent. The route tests run the real Express router and
 * auth middleware over HTTP on a random local port.
 */
import { test, describe, beforeEach, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import jwt from 'jsonwebtoken';
import { FakeCollection, installMailStub, oid } from './helpers/fakeDb';

installMailStub();
process.env.STRIPE_SECRET_KEY =
  process.env.STRIPE_SECRET_KEY || 'sk_test_dummy';

/* eslint-disable @typescript-eslint/no-var-requires */
const express = require('express');
const config = require('../app/config').default;
const { User } = require('../app/modules/user/user.model');
const { Payment } = require('../app/modules/payment/payment.model');
const {
  stripe,
  createStripePaymentSession,
} = require('../app/modules/payment/payment.utils');
const {
  StripeWebhookEvent,
} = require('../app/modules/stripeConnect/stripeConnect.model');
const {
  stripeConnectService,
} = require('../app/modules/stripeConnect/stripeConnect.service');
const {
  StripeConnectRoutes,
} = require('../app/modules/stripeConnect/stripeConnect.route');
const {
  stripeConnectController,
} = require('../app/modules/stripeConnect/stripeConnect.controller');
const globalErrorHandler =
  require('../app/middleware/globalErrorhandler').default;
const {
  deriveStripeAccountStatus,
  createRefreshState,
  verifyRefreshState,
} = require('../app/modules/stripeConnect/stripeConnect.utils');
/* eslint-enable @typescript-eslint/no-var-requires */

const WEBHOOK_SECRET = 'whsec_test_secret';
config.jwt_access_secret = 'test-access-secret';
config.BACKEND_URL = 'https://api.frafol.test';
config.stripe_connect.webhook_secret = WEBHOOK_SECRET;
config.stripe_connect.refresh_url = undefined; // → {BACKEND_URL}/api/v1/stripe-connect/refresh
config.stripe_connect.return_url = 'https://frafol.test/dashboard/payouts';

// ── fakes ────────────────────────────────────────────────────────────────────
const users = new FakeCollection();
users.install(User);
mock.method(
  User,
  'IsUserExistById',
  async (id: any) =>
    users.docs.find((u) => String(u._id) === String(id)) || null,
);

const processedEvents = new Set<string>();
mock.method(StripeWebhookEvent, 'exists', async (f: any) =>
  processedEvents.has(f.eventId) ? { _id: f.eventId } : null,
);
mock.method(StripeWebhookEvent, 'create', async (doc: any) => {
  if (processedEvents.has(doc.eventId))
    throw Object.assign(new Error('dup'), { code: 11000 });
  processedEvents.add(doc.eventId);
  return doc;
});

const stripeAccounts = new Map<string, any>(); // what Stripe "knows"
let accountsCreated: { params: any; options: any }[] = [];
let accountLinksCreated: any[] = [];
let accountsDeleted: string[] = [];
let loginLinkFor: string[] = [];
let honourIdempotency = true;
let nextAcct = 1;
const idempotencyCache = new Map<string, any>();

const newStripeAccount = (metadata: any) => {
  const acct = {
    id: `acct_test_${nextAcct++}`,
    object: 'account',
    details_submitted: false,
    payouts_enabled: false,
    capabilities: { transfers: 'inactive' },
    requirements: {
      disabled_reason: 'requirements.past_due',
      past_due: ['individual.first_name'],
    },
    metadata,
  };
  stripeAccounts.set(acct.id, acct);
  return acct;
};

mock.method(stripe.accounts, 'create', async (params: any, options: any) => {
  accountsCreated.push({ params, options });
  await new Promise((r) => setTimeout(r, 5)); // let parallel requests interleave
  if (honourIdempotency && options?.idempotencyKey) {
    if (!idempotencyCache.has(options.idempotencyKey)) {
      idempotencyCache.set(
        options.idempotencyKey,
        newStripeAccount(params.metadata),
      );
    }
    return idempotencyCache.get(options.idempotencyKey);
  }
  return newStripeAccount(params.metadata);
});
let platformCountry = 'SK'; // retrieve() without an id = the platform account
mock.method(stripe.accounts, 'retrieve', async (id?: string) => {
  if (!id) return { id: 'acct_platform', country: platformCountry };
  const acct = stripeAccounts.get(id);
  if (!acct)
    throw Object.assign(new Error('No such account'), {
      type: 'StripeInvalidRequestError',
    });
  return acct;
});
mock.method(stripe.accounts, 'del', async (id: string) => {
  accountsDeleted.push(id);
  stripeAccounts.delete(id);
  return { id, deleted: true };
});
mock.method(stripe.accounts, 'createLoginLink', async (id: string) => {
  loginLinkFor.push(id);
  if (!stripeAccounts.get(id)?.details_submitted) {
    throw Object.assign(new Error('not onboarded'), {
      type: 'StripeInvalidRequestError',
    });
  }
  return {
    object: 'login_link',
    url: `https://connect.stripe.com/express/test_login_${id}`,
  };
});
mock.method(stripe.accountLinks, 'create', async (params: any) => {
  accountLinksCreated.push(params);
  return {
    object: 'account_link',
    url: `https://connect.stripe.com/setup/e/${params.account}/link${accountLinksCreated.length}`,
    expires_at: Math.floor(Date.now() / 1000) + 300,
  };
});

const addUser = (over: Record<string, any> = {}) =>
  users.insert({
    _id: oid(),
    email: `creator${users.docs.length}@frafol.test`,
    role: 'photographer',
    adminVerified: 'verified',
    isBlocked: false,
    isDeleted: false,
    ...over,
  });

const signedWebhook = (event: any) => {
  const payload = JSON.stringify(event);
  const header = stripe.webhooks.generateTestHeaderString({
    payload,
    secret: WEBHOOK_SECRET,
  });
  return { body: Buffer.from(payload), header };
};

const accountUpdatedEvent = (
  accountId: string,
  id = `evt_${Math.random().toString(36).slice(2)}`,
) => ({
  id,
  object: 'event',
  type: 'account.updated',
  data: { object: { id: accountId, object: 'account' } },
});

beforeEach(() => {
  users.reset();
  processedEvents.clear();
  stripeAccounts.clear();
  idempotencyCache.clear();
  accountsCreated = [];
  accountLinksCreated = [];
  accountsDeleted = [];
  loginLinkFor = [];
  honourIdempotency = true;
  nextAcct = 1;
});

// ── 1-3: onboarding ──────────────────────────────────────────────────────────
describe('POST /onboarding (service)', () => {
  test('1+2. creator without an account gets an Express account (saved) and an onboarding link', async () => {
    const user = addUser();
    const result = await stripeConnectService.startOnboarding(String(user._id));

    assert.equal(accountsCreated.length, 1);
    const { params, options } = accountsCreated[0];
    assert.equal(params.type, 'express');
    assert.equal(params.country, 'SK');
    assert.equal(params.email, user.email);
    assert.deepEqual(params.capabilities, { transfers: { requested: true } });
    assert.deepEqual(params.metadata, { userId: String(user._id) });
    assert.equal(
      options.idempotencyKey,
      `frafol-connect-account-${user._id}-full`,
    );
    assert.equal(params.tos_acceptance, undefined, 'SK platform: full agreement');

    const saved = users.docs[0];
    assert.equal(saved.stripeAccountId, 'acct_test_1');
    assert.equal(saved.stripeAccountStatus, 'pending');
    assert.equal(saved.stripeDetailsSubmitted, false);

    assert.equal(accountLinksCreated.length, 1);
    const link = accountLinksCreated[0];
    assert.equal(link.type, 'account_onboarding');
    assert.equal(link.account, 'acct_test_1');
    assert.equal(link.return_url, 'https://frafol.test/dashboard/payouts');
    assert.match(
      link.refresh_url,
      /^https:\/\/api\.frafol\.test\/api\/v1\/stripe-connect\/refresh\?state=/,
    );
    assert.equal(
      result.url,
      'https://connect.stripe.com/setup/e/acct_test_1/link1',
    );
    assert.equal(result.stripeAccountId, 'acct_test_1');
  });

  test('3. starting again reuses the saved account and only makes a fresh link', async () => {
    const user = addUser();
    await stripeConnectService.startOnboarding(String(user._id));
    const second = await stripeConnectService.startOnboarding(String(user._id));

    assert.equal(accountsCreated.length, 1, 'no second Stripe account');
    assert.equal(accountLinksCreated.length, 2, 'a fresh link each time');
    assert.equal(second.stripeAccountId, 'acct_test_1');
  });

  test('concurrent starts save exactly one account (idempotency key → same account)', async () => {
    const user = addUser();
    const results = await Promise.all(
      [1, 2, 3].map(() =>
        stripeConnectService.startOnboarding(String(user._id)),
      ),
    );
    assert.deepEqual(
      new Set(results.map((r: any) => r.stripeAccountId)),
      new Set(['acct_test_1']),
    );
    assert.equal(stripeAccounts.size, 1);
    assert.equal(accountsDeleted.length, 0);
  });

  test('if Stripe still returns a different account to a racing request, the loser is deleted', async () => {
    honourIdempotency = false;
    const user = addUser();
    const results = await Promise.all(
      [1, 2].map(() => stripeConnectService.startOnboarding(String(user._id))),
    );
    const winner = users.docs[0].stripeAccountId;
    assert.ok(results.every((r: any) => r.stripeAccountId === winner));
    assert.equal(accountsDeleted.length, 1);
    assert.notEqual(accountsDeleted[0], winner);
  });

  test('ineligible users are refused before anything is created', async () => {
    const cases = [
      addUser({ role: 'user', adminVerified: 'verified' }),
      addUser({ role: 'photographer', adminVerified: 'pending' }),
      addUser({ role: 'videographer', isBlocked: true }),
    ];
    for (const u of cases) {
      await assert.rejects(
        stripeConnectService.startOnboarding(String(u._id)),
        { statusCode: 403 },
      );
    }
    assert.equal(accountsCreated.length, 0);
  });

  test('companies (gear sellers) are eligible', async () => {
    const company = addUser({ role: 'company', adminVerified: 'verified' });
    const r = await stripeConnectService.startOnboarding(String(company._id));
    assert.equal(r.stripeAccountId, 'acct_test_1');
  });

  // keep LAST in this block: the platform country is cached per process, so this test reloads
  // the service module to start with an empty cache
  test('platform outside SK (e.g. US test account) → cross-border "recipient" agreement', async () => {
    platformCountry = 'US';
    const servicePath = require.resolve(
      '../app/modules/stripeConnect/stripeConnect.service',
    );
    delete require.cache[servicePath];
    const { stripeConnectService: fresh } = require(servicePath);
    try {
      const user = addUser();
      await fresh.startOnboarding(String(user._id));
      const { params, options } = accountsCreated[0];
      assert.deepEqual(params.tos_acceptance, { service_agreement: 'recipient' });
      assert.deepEqual(params.capabilities, { transfers: { requested: true } });
      assert.equal(
        options.idempotencyKey,
        `frafol-connect-account-${user._id}-recipient`,
      );
    } finally {
      platformCountry = 'SK';
    }
  });
});

// ── 4-6: webhook ─────────────────────────────────────────────────────────────
describe('POST /webhook (account.updated)', () => {
  const onboardedUser = async () => {
    const user = addUser();
    await stripeConnectService.startOnboarding(String(user._id));
    return users.docs.find((u) => String(u._id) === String(user._id));
  };

  test("4+5. completed onboarding → user becomes active from Stripe's CURRENT account state", async () => {
    const user = await onboardedUser();
    Object.assign(stripeAccounts.get(user.stripeAccountId), {
      details_submitted: true,
      payouts_enabled: true,
      capabilities: { transfers: 'active' },
      requirements: { disabled_reason: null, past_due: [] },
    });

    const { body, header } = signedWebhook(
      accountUpdatedEvent(user.stripeAccountId),
    );
    const result = await stripeConnectService.handleWebhookEvent(body, header);

    assert.deepEqual(result, { handled: true, duplicate: false });
    const after = users.docs[0];
    assert.equal(after.stripeAccountStatus, 'active');
    assert.equal(after.stripeDetailsSubmitted, true);
    assert.equal(after.stripePayoutsEnabled, true);
    assert.equal(after.stripeTransfersEnabled, true);
  });

  test('details submitted but Stripe still verifying → pending, not active', async () => {
    const user = await onboardedUser();
    Object.assign(stripeAccounts.get(user.stripeAccountId), {
      details_submitted: true,
      payouts_enabled: false,
      capabilities: { transfers: 'pending' },
      requirements: {
        disabled_reason: 'requirements.pending_verification',
        past_due: [],
      },
    });
    const { body, header } = signedWebhook(
      accountUpdatedEvent(user.stripeAccountId),
    );
    await stripeConnectService.handleWebhookEvent(body, header);

    assert.equal(users.docs[0].stripeAccountStatus, 'pending');
    assert.equal(users.docs[0].stripeDetailsSubmitted, true);
    assert.equal(users.docs[0].stripeTransfersEnabled, false);
  });

  test('6. a redelivered event is skipped (no second Stripe call / write)', async () => {
    const user = await onboardedUser();
    const event = accountUpdatedEvent(user.stripeAccountId, 'evt_same');
    const first = signedWebhook(event);
    await stripeConnectService.handleWebhookEvent(first.body, first.header);

    const retrieveCalls = (stripe.accounts.retrieve as any).mock.callCount();
    const again = signedWebhook(event);
    const result = await stripeConnectService.handleWebhookEvent(
      again.body,
      again.header,
    );

    assert.deepEqual(result, { handled: true, duplicate: true });
    assert.equal(
      (stripe.accounts.retrieve as any).mock.callCount(),
      retrieveCalls,
    );
  });

  test('6b. two deliveries of the same event racing both succeed (one record)', async () => {
    const user = await onboardedUser();
    const event = accountUpdatedEvent(user.stripeAccountId, 'evt_race');
    const a = signedWebhook(event);
    const b = signedWebhook(event);
    const results = await Promise.all([
      stripeConnectService.handleWebhookEvent(a.body, a.header),
      stripeConnectService.handleWebhookEvent(b.body, b.header),
    ]);
    assert.ok(results.every((r: any) => r.handled));
    assert.equal(processedEvents.size, 1);
  });

  test('bad signature, parsed (non-raw) body, missing secret are rejected', async () => {
    const user = await onboardedUser();
    const { body } = signedWebhook(accountUpdatedEvent(user.stripeAccountId));
    await assert.rejects(
      stripeConnectService.handleWebhookEvent(body, 't=1,v1=bad'),
      { statusCode: 400 },
    );
    await assert.rejects(
      stripeConnectService.handleWebhookEvent({ id: 'x' }, 'sig'),
      { statusCode: 400 },
    );

    config.stripe_connect.webhook_secret = undefined;
    try {
      const signed = signedWebhook(accountUpdatedEvent(user.stripeAccountId));
      await assert.rejects(
        stripeConnectService.handleWebhookEvent(signed.body, signed.header),
        {
          statusCode: 500,
        },
      );
    } finally {
      config.stripe_connect.webhook_secret = WEBHOOK_SECRET;
    }
  });

  test('database failure → error (Stripe retries) and the event is NOT marked processed', async () => {
    const user = await onboardedUser();
    const original = User.findOneAndUpdate;
    User.findOneAndUpdate = () => ({
      select: () => Promise.reject(new Error('db down')),
    });
    try {
      const { body, header } = signedWebhook(
        accountUpdatedEvent(user.stripeAccountId, 'evt_dbfail'),
      );
      await assert.rejects(
        stripeConnectService.handleWebhookEvent(body, header),
        /db down/,
      );
      assert.equal(processedEvents.has('evt_dbfail'), false);
    } finally {
      User.findOneAndUpdate = original;
    }
  });

  test('our account not saved on the user yet → retryable error; foreign account → ignored', async () => {
    const ours = newStripeAccount({ userId: String(oid()) });
    const s1 = signedWebhook(accountUpdatedEvent(ours.id, 'evt_ours'));
    await assert.rejects(
      stripeConnectService.handleWebhookEvent(s1.body, s1.header),
      { statusCode: 409 },
    );
    assert.equal(processedEvents.has('evt_ours'), false);

    const foreign = newStripeAccount({});
    const s2 = signedWebhook(accountUpdatedEvent(foreign.id, 'evt_foreign'));
    const r = await stripeConnectService.handleWebhookEvent(s2.body, s2.header);
    assert.equal(r.handled, true);
    assert.equal(processedEvents.has('evt_foreign'), true);
  });

  test('other event types are acknowledged and ignored', async () => {
    const { body, header } = signedWebhook({
      id: 'evt_other',
      object: 'event',
      type: 'payout.paid',
      data: { object: {} },
    });
    const r = await stripeConnectService.handleWebhookEvent(body, header);
    assert.deepEqual(r, { handled: false });
    assert.equal(processedEvents.size, 0);
  });
});

describe('deriveStripeAccountStatus', () => {
  const acct = (o: any) => ({
    details_submitted: false,
    payouts_enabled: false,
    capabilities: {},
    requirements: { disabled_reason: null, past_due: [] },
    ...o,
  });
  test('maps Stripe state to our four statuses', () => {
    assert.equal(deriveStripeAccountStatus(null), 'not_connected');
    assert.equal(deriveStripeAccountStatus(acct({})), 'pending');
    assert.equal(
      deriveStripeAccountStatus(
        acct({
          details_submitted: true,
          payouts_enabled: true,
          capabilities: { transfers: 'active' },
        }),
      ),
      'active',
    );
    // payouts on but transfers not active → not active
    assert.equal(
      deriveStripeAccountStatus(
        acct({
          details_submitted: true,
          payouts_enabled: true,
          capabilities: { transfers: 'pending' },
        }),
      ),
      'pending',
    );
    assert.equal(
      deriveStripeAccountStatus(
        acct({
          details_submitted: true,
          requirements: {
            disabled_reason: 'requirements.past_due',
            past_due: ['x'],
          },
        }),
      ),
      'restricted',
    );
    assert.equal(
      deriveStripeAccountStatus(
        acct({
          requirements: { disabled_reason: 'rejected.fraud', past_due: [] },
        }),
      ),
      'restricted',
    );
    assert.equal(
      deriveStripeAccountStatus(
        acct({
          details_submitted: true,
          requirements: {
            disabled_reason: null,
            past_due: ['external_account'],
          },
        }),
      ),
      'restricted',
    );
    // not submitted yet: Stripe reports past_due for a fresh account, that is still "pending"
    assert.equal(
      deriveStripeAccountStatus(
        acct({
          requirements: {
            disabled_reason: 'requirements.past_due',
            past_due: ['x'],
          },
        }),
      ),
      'pending',
    );
  });
});

// ── 7: Express Dashboard ─────────────────────────────────────────────────────
describe('POST /dashboard-link', () => {
  test('7. onboarded creator gets a login link for the EXISTING account', async () => {
    const user = addUser();
    await stripeConnectService.startOnboarding(String(user._id));
    stripeAccounts.get('acct_test_1').details_submitted = true;

    const r = await stripeConnectService.createDashboardLink(String(user._id));
    assert.equal(
      r.url,
      'https://connect.stripe.com/express/test_login_acct_test_1',
    );
    assert.deepEqual(loginLinkFor, ['acct_test_1']);
    assert.equal(accountsCreated.length, 1);
  });

  test('no account → 400; onboarding unfinished → 400 (not 502)', async () => {
    const fresh = addUser();
    await assert.rejects(
      stripeConnectService.createDashboardLink(String(fresh._id)),
      { statusCode: 400 },
    );
    await stripeConnectService.startOnboarding(String(fresh._id));
    await assert.rejects(
      stripeConnectService.createDashboardLink(String(fresh._id)),
      { statusCode: 400 },
    );
  });
});

// ── refresh_url ──────────────────────────────────────────────────────────────
describe('GET /refresh', () => {
  test('valid state → fresh link for the same account, never a new account', async () => {
    const user = addUser();
    await stripeConnectService.startOnboarding(String(user._id));
    const state = new URL(accountLinksCreated[0].refresh_url).searchParams.get(
      'state',
    );

    const url = await stripeConnectService.refreshOnboarding(state);
    assert.equal(url, 'https://connect.stripe.com/setup/e/acct_test_1/link2');
    assert.equal(accountsCreated.length, 1);
  });

  test('missing / tampered / expired / other-account / access-token states are refused', async () => {
    const user = addUser();
    await stripeConnectService.startOnboarding(String(user._id));

    await assert.rejects(stripeConnectService.refreshOnboarding(undefined), {
      statusCode: 401,
    });
    await assert.rejects(stripeConnectService.refreshOnboarding('garbage'), {
      statusCode: 401,
    });

    const expired = jwt.sign(
      {
        purpose: 'stripe_connect_refresh',
        acct: 'acct_test_1',
        exp: Math.floor(Date.now() / 1000) - 10,
      },
      `${config.jwt_access_secret}:stripe_connect_refresh`,
      { subject: String(user._id) },
    );
    await assert.rejects(stripeConnectService.refreshOnboarding(expired), {
      statusCode: 401,
    });

    // a normal login token must not work as a refresh state …
    const accessToken = jwt.sign(
      { userId: String(user._id), role: 'photographer' },
      config.jwt_access_secret,
    );
    assert.equal(verifyRefreshState(accessToken), null);
    // … and a refresh state must not work as a login token
    const state = createRefreshState(String(user._id), 'acct_test_1');
    assert.throws(() => jwt.verify(state, config.jwt_access_secret));

    // state issued for a different account than the one saved
    const stale = createRefreshState(String(user._id), 'acct_other');
    await assert.rejects(stripeConnectService.refreshOnboarding(stale), {
      statusCode: 400,
    });
  });
});

// ── 8-9: HTTP routes + auth ──────────────────────────────────────────────────
describe('routes and authorization (real router + auth middleware)', () => {
  let server: http.Server;
  let base: string;

  before(async () => {
    const app = express();
    app.post(
      '/api/v1/stripe-connect/webhook',
      express.raw({ type: 'application/json' }),
      stripeConnectController.handleWebhook,
    );
    app.use(express.json());
    app.use('/api/v1/stripe-connect', StripeConnectRoutes);
    app.use(globalErrorHandler);
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/stripe-connect`;
  });
  after(() => server.close());

  const tokenFor = (u: any) =>
    jwt.sign(
      { userId: String(u._id), role: u.role, email: u.email },
      config.jwt_access_secret,
    );
  const call = (path: string, opts: { method?: string; token?: string } = {}) =>
    fetch(`${base}${path}`, {
      method: opts.method || 'GET',
      headers: opts.token ? { authorization: opts.token } : {},
      redirect: 'manual',
    });

  test("8. /status returns only the CALLER's own values (no way to name another user)", async () => {
    const alice = addUser({
      stripeAccountId: 'acct_alice',
      stripeAccountStatus: 'active',
      stripePayoutsEnabled: true,
      stripeTransfersEnabled: true,
      stripeDetailsSubmitted: true,
    });
    const bob = addUser();

    const res = await call('/status', { token: tokenFor(bob) });
    assert.equal(res.status, 200);
    const body: any = await res.json();
    assert.deepEqual(body.data, {
      stripeAccountId: null,
      stripeAccountStatus: 'not_connected',
      stripeDetailsSubmitted: false,
      stripePayoutsEnabled: false,
      stripeTransfersEnabled: false,
    });

    const resA: any = await (
      await call('/status', { token: tokenFor(alice) })
    ).json();
    assert.equal(resA.data.stripeAccountId, 'acct_alice');
    assert.equal(resA.data.stripeAccountStatus, 'active');
  });

  test('8b. a regular client (role user) and anonymous callers cannot use creator endpoints', async () => {
    const client = addUser({ role: 'user' });
    assert.equal(
      (await call('/status', { token: tokenFor(client) })).status,
      403,
    );
    assert.equal(
      (await call('/onboarding', { method: 'POST', token: tokenFor(client) }))
        .status,
      403,
    );
    assert.equal((await call('/status')).status, 401);
    assert.equal(accountsCreated.length, 0);
  });

  test('9. admin Stripe info: creators/clients get 403, admins get the fields', async () => {
    const creator = addUser({
      stripeAccountId: 'acct_c',
      stripeAccountStatus: 'pending',
    });
    const otherCreator = addUser({ role: 'videographer' });
    const admin = addUser({ role: 'admin' });

    assert.equal(
      (
        await call(`/admin/users/${creator._id}`, {
          token: tokenFor(otherCreator),
        })
      ).status,
      403,
    );
    assert.equal(
      (await call(`/admin/users/${creator._id}`, { token: tokenFor(creator) }))
        .status,
      403,
    );
    assert.equal((await call(`/admin/users/${creator._id}`)).status, 401);

    const res = await call(`/admin/users/${creator._id}`, {
      token: tokenFor(admin),
    });
    assert.equal(res.status, 200);
    const body: any = await res.json();
    assert.equal(body.data.stripeAccountId, 'acct_c');
    assert.equal(body.data.stripeAccountStatus, 'pending');
    assert.equal(body.data.stripeTransfersEnabled, false);
  });

  test('POST /onboarding over HTTP returns the URL; GET /refresh redirects to Stripe', async () => {
    const creator = addUser();
    const res = await call('/onboarding', {
      method: 'POST',
      token: tokenFor(creator),
    });
    assert.equal(res.status, 200);
    const body: any = await res.json();
    assert.match(body.data.url, /^https:\/\/connect\.stripe\.com\/setup\//);

    const state = new URL(accountLinksCreated[0].refresh_url).searchParams.get(
      'state',
    )!;
    const redirect = await call(`/refresh?state=${encodeURIComponent(state)}`);
    assert.equal(redirect.status, 303);
    assert.match(
      redirect.headers.get('location')!,
      /^https:\/\/connect\.stripe\.com\/setup\/e\/acct_test_1\//,
    );

    const failed = await call('/refresh?state=bad');
    assert.equal(failed.status, 303);
    assert.equal(
      failed.headers.get('location'),
      'https://frafol.test/dashboard/payouts?stripeConnect=refresh_failed',
    );
  });

  test('webhook over HTTP: raw body verifies (200), bad signature 400 without leaking details', async () => {
    const user = addUser();
    await stripeConnectService.startOnboarding(String(user._id));
    const { body, header } = signedWebhook(
      accountUpdatedEvent('acct_test_1', 'evt_http'),
    );

    const ok = await fetch(`${base}/webhook`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': header,
      },
      body,
    });
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), {
      received: true,
      handled: true,
      duplicate: false,
    });

    const bad = await fetch(`${base}/webhook`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': 't=1,v1=nope',
      },
      body,
    });
    assert.equal(bad.status, 400);
    assert.deepEqual(await bad.json(), {
      received: false,
      message: 'Invalid Stripe signature',
    });
  });
});

// ── 10: checkout untouched ───────────────────────────────────────────────────
describe('10. existing Checkout still charges the platform account only', () => {
  test('event checkout session has no transfer_data / application fee / connected account', async () => {
    const calls: any[] = [];
    const sessionsCreate = mock.method(
      stripe.checkout.sessions,
      'create',
      async (...args: any[]) => {
        calls.push(args);
        return {
          id: 'cs_test_1',
          url: 'https://checkout.stripe.com/c/cs_test_1',
        };
      },
    );
    const paymentCreate = mock.method(Payment, 'create', async (doc: any) => ({
      _id: oid(),
      ...doc,
    }));
    try {
      await createStripePaymentSession({
        userId: oid(),
        serviceProviderId: oid(),
        amount: 120,
        originalCommission: 12,
        commission: 12,
        netAmount: 108,
        couponDiscount: 0,
        paymentMethod: 'stripe',
        paymentType: 'event',
        eventOrderId: oid(),
      });
    } finally {
      sessionsCreate.mock.restore();
      paymentCreate.mock.restore();
    }

    assert.equal(calls.length, 1);
    const [params, requestOptions] = calls[0];
    assert.equal(requestOptions, undefined, 'no stripeAccount request option');
    assert.equal(params.payment_intent_data, undefined);
    assert.equal(params.transfer_data, undefined);
    assert.equal(params.application_fee_amount, undefined);
    assert.equal(params.line_items[0].price_data.unit_amount, 12000);
  });
});
