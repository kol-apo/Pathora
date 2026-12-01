/**
 * Settings that switch off every outside service, for any test that starts the
 * app or the data layer. Values set here win over .env.local, because neither
 * Next.js nor dotenv replaces a variable that is already set (even to "").
 * Without this, a test run on a machine with real keys could send real emails.
 */
export const OUTSIDE_SERVICES_OFF = {
  AI_PROVIDER: 'mock',
  AI_API_KEY: '',
  DAILY_API_KEY: '',
  BREVO_API_KEY: '',
  RESEND_API_KEY: '',
  CLOUDINARY_CLOUD_NAME: '',
  CLOUDINARY_API_KEY: '',
  CLOUDINARY_API_SECRET: '',
  AUTH_GOOGLE_ID: '',
  AUTH_GOOGLE_SECRET: '',
} as const;
