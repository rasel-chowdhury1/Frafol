# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Frafol is the backend for a Slovak marketplace. Clients book photographers and videographers (event orders), buy and sell gear (gear marketplace), and join workshops. Professionals buy subscriptions. It is built with Express, TypeScript, Mongoose, Stripe and Socket.IO. User-facing strings and emails are in **Slovak**. `TRANSLATIONS_PENDING.md` lists English strings that still need translating.

## Commands

```bash
npm run dev            # ts-node-dev --transpile-only src/server.ts (also what production runs, see Deploy)
npm run build          # tsc -> dist/
npm test               # node:test runner over src/tests/*.test.ts (ts-node transpile-only)
npm run lint           # eslint
npm run prettier       # format src
npx tsc --noEmit       # type check; the repo has pre-existing errors in unrelated files, so judge only the files you touched
```

To run a single test file:

```bash
node --require ts-node/register/transpile-only --test src/tests/workshopEarnings.test.ts
```

Add `--test-name-pattern="<regex>"` to run one test case.

To run a standalone TS script (for example `scripts/fix-gear-payment-vat.ts`, a dry-run-by-default migration that writes only with `--apply`):

```bash
TS_NODE_PROJECT=tsconfig.json node --require ts-node/register/transpile-only scripts/<file>.ts
```

## Tests

Tests do **not** use a real MongoDB. `src/tests/helpers/fakeDb.ts` provides `FakeCollection`, which patches model statics in memory, plus `installMailStub()`. That stub replaces `src/app/utils/mailSender` in `require.cache`, so it must be called **before** any app module is `require`d. That is why the test files `require()` app modules after the stub instead of using `import`. Aggregations are mocked per test with `mock.method(Model, 'aggregate', ...)`, and time is controlled with `mock.timers`.

## Deploy

`.github/workflows/deploy.yml` deploys on every push to `main`. It SSHes to the VPS, runs `git reset --hard origin/main` and `npm install`, then restarts pm2 `Frafol-Backend`, which runs `npm run dev`. **Pushing to `main` deploys to production.**

## Architecture

The request path is `src/server.ts` → `src/app.ts` → `/api/v1` (`src/app/routes/index.ts`) → module route (`auth(...roles)` → upload → `parseData` → `validateRequest(zod)`) → controller (`catchAsync` + `sendResponse`) → service (throws `AppError`) → Mongoose model. `docs/STANDARD_BACKEND_ARCHITECTURE.md` and `docs/CODING_STANDARDS.md` give the conventions for new code (naming, file roles, soft delete via `isDeleted`, config read only through `src/app/config`).

- Modules live in `src/app/modules/<name>/<name>.{route,controller,service,model,interface,validation,utils}.ts`. The exception is `src/app/commissionSetup/`, an older layout that sits outside `modules/`.
- `auth()` accepts the pseudo-role `'guest'` to allow requests without a token (`req.user` is then `null`).
- `src/app/builder/QueryBuilder.ts` handles list endpoints: `search`, `filter`, `sort` (a comma-separated `sort` query value, defaulting to `-createdAt`), `paginate`, and `fields`. Some services set a whitelisted `sort` before calling it, as `getMyEventOrders` does.
- `server.ts` seeds the default admin and the Slovak towns, starts the cron scheduler, and starts Socket.IO on a separate HTTP server (`SOCKET_PORT`).
- `src/socketIo.ts` holds the `sentNotificationFor...` helpers. Each one saves a notification, emits it over the socket, and sends an email. Services call these helpers instead of the email functions directly.
- All email HTML lives in `src/app/utils/eamilNotifiacation.ts` (a very large file of inline-styled Slovak templates, including the invoice emails). It sends through `utils/mailSender.ts` (nodemailer) or `mailSenderBySES.ts`. `invoicePdfGenerator.ts` builds PDFs with pdfkit. `src/app/queues/` (RabbitMQ) is not wired into the app.
- `src/app/scheduler/autoDeliverEventOrders.ts` (node-cron) auto-cancels unpaid orders after 72h, reminds clients at 120h, and auto-delivers after 168h from `deliveryRequestAt`. It also completes workshops once they have ended in Slovak time (`utils/workshopTime.ts`, `Europe/Bratislava`). It injects notification dependencies so it can be tested.

### Payments (Stripe), the part that spans the most files

- `payment.utils.ts` creates Stripe Checkout Sessions: `createStripePaymentSession` handles event orders, workshops and subscriptions, and `createGearStripePaymentSession` handles gear. There is **no webhook**. `success_url` points to the backend `GET /api/v1/payment/confirm-payment?session_id=...`, and `payment.service.confirmPayment` retrieves the session in a MongoDB transaction, marks the payment `completed` (idempotent), updates the order or workshop or subscription, sends the invoice emails, and then the controller redirects to `FRONT_URL/success` or `FRONT_URL/payment-failed`.
- The **Payment** document has two shapes:
  - Event and workshop payments use top-level `amount`, `commission` and `netAmount`.
  - Gear payments use `serviceProviders[]`, one row per gear order, with `serviceProviderId`, `gearOrderId`, `amount`, `commission`, `netAmount` and `serviceProviderPaid`. Professional earnings for gear read `serviceProviders[].netAmount`, not the top-level fields.
- Gear item money fields: `vatAmount` is the VAT **percent**. `totalVatAmount` is the VAT **money amount**. Use `totalVatAmount` in calculations and invoices. `calculateGearOrderPayout` derives commission as `mainPrice - (price + totalVatAmount)`.
- Platform earnings (`user.service`, `FRAFOL_EARNING_EXPR`): the full `amount` for subscriptions, `commission` for everything else. Admin and professional dashboards (`getAdminDashboardStats`, `getOverviewOfSpecificProfessional`, `getMyEarnings`) aggregate over Payment, EventOrder, GearOrder and WorkshopParticipant.
- Company billing on invoices: `src/app/utils/companyBilling.ts` `resolveCompanyBilling(order, payment, client)` merges company fields from three sources in this priority order: the order, the payment, and the client profile. The order and payment use `ICO`/`DIC`/`IC_DPH`, and the profile uses `ico`/`dic`/`ic_dph`.

### Event order lifecycle

`EventOrder` has `orderType` `direct` or `custom` and a `status` workflow (pending → accepted → delivery requested → delivered, plus cancel requests). A pre-save hook stamps `statusTimestamps` whenever the status changes. Either party can request cancellation. Notifications go to the other party, and `receiverIsClient` decides which email wording is used.
