import * as Joi from 'joi';

export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),
  PORT: Joi.number().default(3000),
  CORS_ORIGINS: Joi.string().default('*'),

  DATABASE_URL: Joi.string().required(),

  REDIS_HOST: Joi.string().required(),
  REDIS_PORT: Joi.number().default(6379),

  JWT_ACCESS_SECRET: Joi.string().min(16).required(),
  JWT_ACCESS_EXPIRY: Joi.string().default('15m'),
  JWT_REFRESH_SECRET: Joi.string().min(16).required(),
  JWT_REFRESH_EXPIRY: Joi.string().default('30d'),

  TWILIO_ACCOUNT_SID: Joi.string().required(),
  TWILIO_AUTH_TOKEN: Joi.string().required(),
  TWILIO_VERIFY_SID: Joi.string().required(),

  AWS_REGION: Joi.string().required(),
  AWS_ACCESS_KEY_ID: Joi.string().required(),
  AWS_SECRET_ACCESS_KEY: Joi.string().required(),
  S3_VOICE_NOTES_BUCKET: Joi.string().required(),
  S3_RECORDINGS_BUCKET: Joi.string().required(),

  AGORA_APP_ID: Joi.string().required(),
  AGORA_APP_CERTIFICATE: Joi.string().required(),
  AGORA_CUSTOMER_KEY: Joi.string().required(),
  AGORA_CUSTOMER_SECRET: Joi.string().required(),
  AGORA_WEBHOOK_SECRET: Joi.string().required(),
  AGORA_RECORDING_REGION: Joi.number().default(0),

  FIREBASE_SERVICE_ACCOUNT_PATH: Joi.string().required(),
});