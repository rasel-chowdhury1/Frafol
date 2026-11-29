import { NextFunction, Request, Response } from 'express';
import httpStatus from 'http-status';
import config from '../../config';
import AppError from '../../error/AppError';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { logger } from '../../utils/logger';
import { stripeConnectService } from './stripeConnect.service';
import { appendQueryParam } from './stripeConnect.utils';

const startOnboarding = catchAsync(async (req: Request, res: Response) => {
  
  const result = await stripeConnectService.startOnboarding(req.user.userId);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Stripe onboarding link created',
    data: result,
  });
});

/**
 * Stripe sends the browser here when an onboarding link expired or was already used.
 * Success → redirect to a fresh Stripe link. Failure → back to the frontend return page with
 * `stripeConnect=refresh_failed` (a browser landing here should never see a JSON error).
 */
const refreshOnboarding = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const url = await stripeConnectService.refreshOnboarding(req.query.state);
    res.redirect(303, url);
  } catch (err: any) {
    const returnUrl = config.stripe_connect.return_url;
    if (!returnUrl) return next(err);
    logger.warn(`Stripe Connect: onboarding refresh failed (${err?.message})`);
    res.redirect(
      303,
      appendQueryParam(returnUrl, 'stripeConnect', 'refresh_failed'),
    );
  }
};

const createDashboardLink = catchAsync(async (req: Request, res: Response) => {
  const result = await stripeConnectService.createDashboardLink(
    req.user.userId,
  );

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Stripe Dashboard login link created',
    data: result,
  });
});

const getMyStatus = catchAsync(async (req: Request, res: Response) => {
  const result = await stripeConnectService.getMyStatus(req.user.userId);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Stripe Connect status retrieved successfully',
    data: result,
  });
});

const getUserStripeStatus = catchAsync(async (req: Request, res: Response) => {
  const result = await stripeConnectService.getUserStripeStatusForAdmin(
    req.params.userId,
  );

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Stripe Connect status retrieved successfully',
    data: result,
  });
});

/**
 * Registered in app.ts with express.raw() BEFORE express.json(), so req.body is the Buffer Stripe
 * signed. Not wrapped in catchAsync: the global error handler echoes the raw error object, and a
 * webhook only needs a status code (any non-2xx makes Stripe retry).
 */
const handleWebhook = async (req: Request, res: Response) => {
  try {
    const result = await stripeConnectService.handleWebhookEvent(
      req.body,
      req.headers['stripe-signature'] as string | undefined,
    );
    res.status(httpStatus.OK).json({ received: true, ...result });
  } catch (err: any) {
    const statusCode =
      err instanceof AppError
        ? err.statusCode
        : httpStatus.INTERNAL_SERVER_ERROR;
    logger.error(
      `Stripe Connect webhook failed (${statusCode}): ${err?.message}`,
    );
    res.status(statusCode).json({
      received: false,
      message:
        err instanceof AppError ? err.message : 'Webhook processing failed',
    });
  }
};

export const stripeConnectController = {
  startOnboarding,
  refreshOnboarding,
  createDashboardLink,
  getMyStatus,
  getUserStripeStatus,
  handleWebhook,
};
