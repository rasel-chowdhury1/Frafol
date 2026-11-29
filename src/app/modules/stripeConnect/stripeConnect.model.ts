import { model, Schema } from 'mongoose';

/**
 * Stripe Connect webhook events that were already applied.
 * The unique `eventId` makes a redelivered event (Stripe retries, or two deliveries racing)
 * a no-op. Rows expire after 30 days; Stripe stops retrying an event after 3 days.
 */
export interface IStripeWebhookEvent {
  eventId: string;
  type: string;
  processedAt: Date;
}

const stripeWebhookEventSchema = new Schema<IStripeWebhookEvent>(
  {
    eventId: { type: String, required: true, unique: true },
    type: { type: String, required: true },
    processedAt: {
      type: Date,
      default: Date.now,
      expires: 60 * 60 * 24 * 30,
    },
  },
  { versionKey: false },
);

export const StripeWebhookEvent = model<IStripeWebhookEvent>(
  'StripeWebhookEvent',
  stripeWebhookEventSchema,
);
