import dotenv from 'dotenv';
import path from 'path';
dotenv.config({ path: path.join((process.cwd(), '.env')) });

const aws = {
  accessKeyId: process.env.S3_BUCKET_ACCESS_KEY,
  secretAccessKey: process.env.S3_BUCKET_SECRET_ACCESS_KEY,
  region: process.env.AWS_REGION,
  bucket: process.env.AWS_BUCKET_NAME,
};

const stripe = {
  stripe_api_key: process.env.STRIPE_API_KEY,
  stripe_api_secret: process.env.STRIPE_API_SECRET,
};

// Stripe Connect (Express) creator onboarding. The Stripe client itself (STRIPE_SECRET_KEY)
// is created once in modules/payment/payment.utils.ts and reused.
const stripe_connect = {
  webhook_secret: process.env.STRIPE_CONNECT_WEBHOOK_SECRET,
  // where Stripe sends the creator when an onboarding link expired / was reused;
  // falls back to this backend's GET /api/v1/stripe-connect/refresh
  refresh_url: process.env.STRIPE_CONNECT_REFRESH_URL,
  // frontend page Stripe sends the creator to after leaving onboarding
  return_url: process.env.STRIPE_CONNECT_RETURN_URL,
};

const smtp = {
  host: process.env.NODEMAILER_HOST,
  port: process.env.NODEMAILER_PORT,
  user: process.env.NODEMAILER_HOST_EMAIL,
  pass: process.env.NODEMAILER_HOST_PASS,
  fromName: process.env.NODEMAILER_FROM_NAME,

  region: process.env.AWS_REGION as string,
  accessKeyId: process.env.AWS_ACCESS_KEY_ID as string,
  secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY as string,

  fromEmail: process.env.MAIL_FROM_EMAIL as string,
}



export default {
  NODE_ENV: process.env.NODE_ENV,
  port: process.env.PORT,
  ip: process.env.IP,
  database_url: process.env.DATABASE_URL,
  FRONTEND_URL: process.env.FRONT_URL,
  BACKEND_URL: process.env.BACKEND_URL,
  client_Url: process.env.CLIENT_URL,
  bcrypt_salt_rounds: process.env.BCRYPT_SALT_ROUNDS,
  jwt_access_secret: process.env.JWT_ACCESS_SECRET,
  jwt_refresh_secret: process.env.JWT_REFRESH_SECRET,
  jwt_access_expires_in: process.env.JWT_ACCESS_EXPIRES_IN,
  jwt_refresh_expires_in: process.env.JWT_REFRESH_EXPIRES_IN,
  admin_email: process.env.ADMIN_EMAIL,
  admin_password: process.env.ADMIN_PASSWORD,
  admin_phone: process.env.ADMIN_PHONE,
  contact_email: process.env.CONTACT_EMAIL,
  nodemailer_host_email: process.env.NODEMAILER_HOST_EMAIL,
  nodemailer_host_pass: process.env.NODEMAILER_HOST_PASS,
  otp_expire_time: process.env.OTP_EXPIRE_TIME,
  otp_token_expire_time: process.env.OTP_TOKEN_EXPIRE_TIME,
  socket_port: process.env.SOCKET_PORT,
  stripe_secret: process.env.STRIPE_API_SECRET,
  stripe_key: process.env.STRIPE_API_KEY,
  aws,
  stripe,
  stripe_connect,
  smtp
};
