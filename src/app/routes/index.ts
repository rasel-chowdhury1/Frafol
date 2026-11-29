import { Router } from "express";
import { userRoutes } from "../modules/user/user.route";
import { authRoutes } from "../modules/auth/auth.route";
import { otpRoutes } from "../modules/otp/otp.routes";
import { settingsRoutes } from "../modules/setting/setting.route";
import { notificationRoutes } from "../modules/notifications/notifications.route";
import { CategoryRoutes } from "../modules/category/category.route";
import { ReviewRoutes } from "../modules/review/review.route";
import { FeedbackRoutes } from "../modules/feedback/feedback.route";
import { GearMarketplaceRoutes } from "../modules/gearMarketplace/gearMarketplace.route";
import { CommissionSetupRoutes } from "../commissionSetup/commissionSetup.route";
import { ReportRoutes } from "../modules/report/report.route";
import { WorkshopRoutes } from "../modules/workshop/workshop.routes";
import { PackageRoutes } from "../modules/package/package.route";
import { EventOrderRoutes } from "../modules/eventOrder/eventOrder.route";
import { PaymentRoutes } from "../modules/payment/payment.route";
import { GearOrderRoutes } from "../modules/gearOrder/gearOrder.route";
import { CommunityRoutes } from "../modules/community/community.routes";
import { CommunityEngagementRoutes } from "../modules/communityEngagementStats/communityEngagementStats.routes";
import { ChatRoutes } from "../modules/chat/chat.route";
import { messageRoutes } from "../modules/message/message.route";
import { CouponRoutes } from "../modules/coupon/coupon.route";
import { InsuranceRoutes } from "../modules/insurance/insurance.route";
import { SubscribeRoutes } from "../modules/subscribe/subscribe.routes";
import { ContactRoutes } from "../modules/contactUs/contactUs.route";
import path from "path";
import { SubscriptionRoutes } from "../modules/subscription/subscription.route";
import { TownRoutes } from "../modules/town/town.route";
import { WorkshopParticipantRoutes } from "../modules/workshopParticipant/workshopParticipant.route";
import { EmailUnsubscribeRoutes } from "../modules/emailUnsubscribe/emailUnsubscribe.route";
import { MySubscriptionRoutes } from "../modules/mySubscription/mySubscription.route";
import { EmailTestRoutes } from "../modules/emailTest/emailTest.route";
import { StripeConnectRoutes } from "../modules/stripeConnect/stripeConnect.route";

const router = Router();

const moduleRoutes = [
  {
    path: '/users',
    route: userRoutes,
  },
  {
    path: '/auth',
    route: authRoutes,
  },
  {
    path: "/otp",
    route: otpRoutes
  },
  {
    path: "/settings",
    route: settingsRoutes
  },
  {
     path: "/notifications",
     route: notificationRoutes
  },
  {
     path: "/category",
     route: CategoryRoutes
  },
  {
     path: "/review",
     route: ReviewRoutes
  },
  {
     path: "/feedback",
     route: FeedbackRoutes
  },
  {
     path: "/marketPlace",
     route: GearMarketplaceRoutes
  },
  {
     path: "/workshop",
     route: WorkshopRoutes
  },
  {
   path: "/workshopParticipant",
   route: WorkshopParticipantRoutes
  },
  {
   path : "/package",
   route : PackageRoutes
  },
  {
     path: "/commissionSetup",
     route: CommissionSetupRoutes
  },
  {
     path: "/report",
     route: ReportRoutes
  },
   {
      path: '/event-order',
      route: EventOrderRoutes
   },
   {
      path: '/gear-order',
      route: GearOrderRoutes
   },
   {
      path: '/payment',
      route: PaymentRoutes
   },

   {
   path: "/community",
   route: CommunityRoutes
   },
   {
   path: "/community-engagement",
   route: CommunityEngagementRoutes
   },
   {
   path: "/chat",
   route: ChatRoutes
   },
   {
   path: "/message",
   route: messageRoutes
   },
   {
   path: "/coupon",
   route: CouponRoutes
   },
   {
      path: "/insurange",
      route: InsuranceRoutes
   },
   {
      path: "/subscribe",
      route: SubscribeRoutes
   },
   {
      path: "/subscription",
      route: SubscriptionRoutes
   },

   {
      path: "/my-subscription",
      route: MySubscriptionRoutes
   },

   {
      path: "/contact-us",
      route: ContactRoutes
   },

   {
      path: "/town",
      route: TownRoutes
   },

   {
      path: "/email",
      route: EmailUnsubscribeRoutes
   },

   {
      path: "/email-test",
      route: EmailTestRoutes
   },

   {
      path: "/stripe-connect",
      route: StripeConnectRoutes
   }

];

moduleRoutes.forEach((route) => router.use(route.path, route.route));

export default router;