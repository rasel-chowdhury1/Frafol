import { getWorkshopStart } from '../../utils/workshopTime';
import Stripe from "stripe";
import AppError from "../../error/AppError";
import { IPayment } from "./payment.interface";
import { Payment } from "./payment.model";
import { GearOrder } from "../gearOrder/gearOrder.model";
import { GearMarketplace } from "../gearMarketplace/gearMarketplace.model";
import { Workshop } from "../workshop/workshop.model";
import { WorkshopParticipant } from "../workshopParticipant/workshopParticipant.model";


export const stripe = new Stripe(process.env.STRIPE_SECRET_KEY as string, {
  apiVersion: "2025-09-30.clover", // ✅ Valid latest version
  typescript: true,
});

// 🔹 Convert Euro to Cents for Stripe
const calculateAmount = (amount: number) => Math.round(Number(amount) * 100);

/**
 * 🔹 createStripePaymentSession
 * --------------------------------------------------------
 * Creates Stripe Checkout session and stores payment record
 * Used for event, gear, or workshop payments.
 */
export const createStripePaymentSession = async (payload: {
  userId: any;
  serviceProviderId: any;
  amount: number;
  originalCommission: number;
  commission: number;
  netAmount: number;
  couponCode?: string;
  couponDiscount: number;
  paymentMethod: "stripe" | "card" | "bank" ;
  paymentType: "event" | "gear" | "workshop" | "subscription";
  eventOrderId?: any;
  workshopId?: any;
  gearOrderId?: any;
  subscriptionDays?: number;
  name?: string;
  streetAddress?: string ;
  town?: string, 
  zipCode?: string;
  country?: string , 
  isRegisterAsCompany?: boolean, 
  companyName?: string, 
  ICO?: string, 
  DIC?: string, 
  IC_DPH?: string
}) => {
  
  const {
    userId,
    serviceProviderId,
    amount,
    originalCommission,
    commission,
    netAmount,
    couponCode,
    couponDiscount,
    paymentMethod,
    paymentType,
    eventOrderId,
    workshopId,
    subscriptionDays,
    name,
    streetAddress, 
    town, 
    zipCode,
    country, 
    isRegisterAsCompany, 
    companyName, 
    ICO, 
    DIC, 
    IC_DPH
  } = payload;

  // ✅ Validate required fields


  if ( !userId || !amount || !paymentMethod || !paymentType) {
    throw new AppError(400, "Missing required payment details");
  }


  
  let finalServiceProviderId = serviceProviderId;

  // ======================================================
  // 🔹 Workshop Specific Validations
  // ======================================================
  if (paymentType === "workshop") {
    if (!workshopId) throw new AppError(400, "workshopId is required for workshop payment");

    const workshop = await Workshop.findById(workshopId);
    if (!workshop) throw new AppError(404, "Workshop not found");

     // 🚫 Prevent the author from joining their own workshop
    if (workshop.authorId.toString() === userId.toString()) {
      throw new AppError(400, "Authors cannot register for their own workshop");
    }
    
     // 🔸 Check if user already joined this workshop
    const existingParticipant = await WorkshopParticipant.findOne({
      workshopId,
      clientId: userId,
      isDeleted: false,
    });

    if (existingParticipant) {
      throw new AppError(400, "Na tento workshop ste už prihlásení");
    }

    // Check if workshop expired — start time is evaluated in Slovak time (not the server's timezone,
    // which could make a workshop look "expired" a day early)
    if (getWorkshopStart(workshop.date, workshop.time) < new Date()) {
      throw new AppError(400, "Workshop is already expired");
    }

    // Check participant limit
    const participantsCount = await WorkshopParticipant.countDocuments({ workshopId });
    
    if (workshop.maxParticipant > 0 && participantsCount >= workshop.maxParticipant) {
      throw new AppError(400, "Workshop participant limit reached");
    }

    finalServiceProviderId = workshop.authorId; // instructor
  }


  // Product name + description shown to the client on the Stripe Checkout page (Slovak)
  let productName = `${paymentType.toUpperCase()} Payment`;
  let description = `${paymentType} booking payment`;

  if (paymentType === "event") {
    productName = "Fotenie alebo natáčanie";
    description = "Platba za fotenie alebo natáčanie";
  } else if (paymentType === "workshop") {
    productName = "Kurz";
    description = "Platba za kurz";
  } else if (paymentType === "subscription") {
    description = `Subscription for ${subscriptionDays} days`;
  }


    // ✅ Create Stripe Checkout Session
  const session = await stripe.checkout.sessions.create({
    payment_method_types: ["card"],
    mode: "payment",
    locale: "sk",
    line_items: [
      {
        price_data: {
          currency: "eur",
          product_data: {
            name: productName,
            description: description,
          },
          unit_amount: Math.round(amount * 100), // convert to cents
        },
        quantity: 1,
      },
    ],
    success_url: `${process.env.BACKEND_URL}/api/v1/payment/confirm-payment?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${process.env.BACKEND_URL}/api/v1/payment/cancel`,
    invoice_creation: { enabled: true },
  });


  // ✅ Create local payment record in DB
  const newPayment: IPayment = {
    transactionId: session.id,
    userId,
    serviceProviderId,
    amount,
    originalCommission,
    commission,
    netAmount,
    couponCode,
    couponDiscount,
    paymentStatus: "pending",
    paymentMethod,
    paymentType,
    eventOrderId,
    workshopId,
    subscriptionDays,
    name,
    streetAddress, town, zipCode, country, isRegisterAsCompany, companyName, ICO, DIC, IC_DPH
  };

  let paymentRecord;
  
  try {
    paymentRecord = await Payment.create(newPayment);

    // console.log("payemnt create =>>> ", paymentRecord)
  }
  catch (error) {
    console.log("=== error =>>>> ",error)
    return
  }




  // ✅ Return the checkout URL and details
  return {
    checkoutUrl: session.url,
    paymentId: paymentRecord._id,
    currency: "EUR",
  };
};



const round2 = (n: number) => Number(n.toFixed(2));

/**
 * Money split for ONE gear order (one marketplace item):
 *  - amount     = what the customer paid for it: mainPrice + shipping
 *  - commission = platform's cut: mainPrice − (price + totalVatAmount)
 *  - netAmount  = seller payout: price + totalVatAmount + shipping (the seller ships the item)
 * Same formula as the payment-level totals in createGearOrders.
 */
export const calculateGearOrderPayout = (item: {
  mainPrice?: number;
  price?: number;
  totalVatAmount?: number;
  shippingCompany?: { price?: number } | null;
}) => {
  const mainPrice = item?.mainPrice || 0;
  const shipping = item?.shippingCompany?.price || 0;
  const commission = mainPrice - ((item?.price || 0) + (item?.totalVatAmount || 0));
  const amount = mainPrice + shipping;
  return {
    amount: round2(amount),
    commission: round2(commission),
    netAmount: round2(amount - commission),
  };
};

export const createGearStripePaymentSession = async (payload: {
  userId: any;
  gearOrderIds: any[];
  amount: number;
  commission: number;
  netAmount: number;
  paymentMethod: "stripe" | "card" | "bank";
}) => {
  const {
    userId,
    gearOrderIds,
    amount,
    commission,
    netAmount,
    paymentMethod,
  } = payload;

  console.log({payload})

  if (!userId || !amount || !paymentMethod) {
    throw new AppError(400, "Missing required payment details");
  }

  // 🔹 Fetch GearOrders
  const orders = await GearOrder.find({ _id: { $in: gearOrderIds } });
  if (!orders.length) throw new AppError(404, "Gear orders not found");

  // 🔹 Fetch corresponding GearMarketplace items
  const gearItemIds = orders.map((o) => o.gearMarketplaceId);
  const gearItems = await GearMarketplace.find({ _id: { $in: gearItemIds } });

  // 🔹 Build service provider breakdown
  const serviceProvidersBreakdown = orders.map((order) => {
    const item = gearItems.find((g) => g._id.toString() === order.gearMarketplaceId.toString());
    if (!item) throw new AppError(400, "GearMarketplace item not found for order");

    return {
      serviceProviderId: order.sellerId,
      gearOrderId: order._id,
      ...calculateGearOrderPayout(item),
    };
  });
  
  // ✅ Create Stripe Checkout Session (one for all)
  const session = await stripe.checkout.sessions.create({
    payment_method_types: ["card"],
    mode: "payment",
    line_items: [
      {
        price_data: {
          currency: "eur",
          product_data: {
            name: "Technika z bazáru",
            description: `Platba za ${gearOrderIds.length} ks z bazára`,
          },
          unit_amount: Math.round(amount * 100),
        },
        quantity: 1,
      },
    ],
    success_url: `${process.env.BACKEND_URL}/api/v1/payment/confirm-payment?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${process.env.BACKEND_URL}/api/v1/payment/cancel`,
    invoice_creation: { enabled: true },
  });

  try {
      // ✅ Save one payment record for all orders
  const paymentRecord = await Payment.create({
    transactionId: session.id,
    userId,
    serviceProviders: serviceProvidersBreakdown, // array of seller IDs
    amount,
    commission,
    netAmount,
    paymentStatus: "pending",
    paymentMethod,
    paymentType: "gear",
    gearOrderIds
  });


  return {
    checkoutUrl: session.url,
    paymentId: paymentRecord._id,
  };
  } catch (error) {
    console.log(error)
  }

  
};
