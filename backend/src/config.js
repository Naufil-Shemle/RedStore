import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });
const env = process.env;
export const config = {
  environment: env.NODE_ENV || 'production',
  port: Number(env.PORT || 3000),
  origin: new URL(env.APP_ORIGIN || 'http://127.0.0.1:5173').origin,
  trustProxyHops: Number(env.TRUST_PROXY_HOPS || 0),
  databaseUrl: env.DATABASE_URL,
  testDatabaseUrl: env.TEST_DATABASE_URL,
  jwtSecret: env.JWT_SECRET,
  otpSecret: env.OTP_SECRET,
  razorpayKeyId: env.RAZORPAY_KEY_ID,
  razorpayKeySecret: env.RAZORPAY_KEY_SECRET,
  razorpayWebhookSecret: env.RAZORPAY_WEBHOOK_SECRET,
  mailMode: env.MAIL_MODE || 'console',
  smtpHost: env.SMTP_HOST,
  smtpPort: Number(env.SMTP_PORT || 587),
  smtpSecure: env.SMTP_SECURE === 'true',
  smtpUser: env.SMTP_USER,
  smtpPass: env.SMTP_PASS,
  mailFrom: env.MAIL_FROM || 'RedStore <noreply@example.com>'
};
export function validateConfig() {
  if (!['development', 'test', 'production'].includes(config.environment)) throw new Error('NODE_ENV must be development, test or production');
  if (config.razorpayKeyId && !/^rzp_test_[A-Za-z0-9]+$/.test(config.razorpayKeyId)) {
    throw new Error('Only Razorpay Test Mode keys are supported');
  }
  if (!Number.isInteger(config.trustProxyHops) || config.trustProxyHops < 0 || config.trustProxyHops > 10) throw new Error('TRUST_PROXY_HOPS must be an integer from 0 to 10');
  if (!config.databaseUrl) throw new Error('DATABASE_URL is required');
  for (const [name, value] of [['JWT_SECRET', config.jwtSecret], ['OTP_SECRET', config.otpSecret]]) {
    if (!value || value.length < 32 || value.startsWith('replace-')) throw new Error(`${name} must be a unique random secret of at least 32 characters`);
  }
  if (config.jwtSecret === config.otpSecret) throw new Error('JWT_SECRET and OTP_SECRET must differ');
  if (!['console', 'smtp'].includes(config.mailMode)) throw new Error('MAIL_MODE must be console or smtp');
  if (config.mailMode === 'smtp' && !config.smtpHost) throw new Error('SMTP_HOST is required in smtp mode');
  if (config.environment === 'production' && (config.mailMode !== 'smtp' || !config.origin.startsWith('https://'))) {
    throw new Error('Production requires SMTP and an HTTPS APP_ORIGIN');
  }
}
