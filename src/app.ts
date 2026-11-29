import dns from 'dns';
dns.setServers(['8.8.8.8', '8.8.4.4'])

/* eslint-disable no-undef */
/* eslint-disable no-unused-vars */
/* eslint-disable @typescript-eslint/no-unused-vars */
/* eslint-disable @typescript-eslint/no-explicit-any */
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { Application, Request, Response, NextFunction } from 'express';
import rateLimit from 'express-rate-limit';

import router from './app/routes';
import notFound from './app/middleware/notfound';
import globalErrorHandler from './app/middleware/globalErrorhandler';
import serverHomePage from './app/helpers/serverHomePage';
import { logErrorHandler, logHttpRequests } from './app/utils/logger';
import { stripeConnectController } from './app/modules/stripeConnect/stripeConnect.controller';

const app: Application = express();

/* ---------- Raw-body webhooks (must stay BEFORE express.json()) ---------- */
// Stripe signs the exact request bytes; a parsed JSON body fails signature verification.
app.post(
  '/api/v1/stripe-connect/webhook',
  express.raw({ type: 'application/json' }),
  stripeConnectController.handleWebhook,
);

/* ---------- Core middlewares ---------- */
app.use(express.static('public'));
app.use(express.json({ limit: '200mb' }));
app.use(express.urlencoded({ limit: '200mb', extended: true }));

app.use(express.json());
app.use(cookieParser());


app.use(
  cors({
    origin: true,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  }),
);

app.use(logHttpRequests);

// 👮 Rate Limiter Middleware (apply to all requests)
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 1000000, // limit each IP to 100 requests per 15 min
  message: "🚫 Too many requests from this IP. Please try again later.",
  standardHeaders: true,
  legacyHeaders: false,
});
app.use(limiter); // 👈 Add before your routes

/* ---------- Routes ---------- */
app.use('/api/v1', router);

/* Dashboard (HTML) */
app.get('/', async (_req: Request, res: Response) => {
  const htmlContent = await serverHomePage();
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(htmlContent);
});

/* ---------- Error handling ---------- */
// Error handler middleware
app.use(logErrorHandler);

// Global error handler
app.use(globalErrorHandler);
app.use(notFound);           // 404 -> next(err) -> globalErrorHandler

export default app;
