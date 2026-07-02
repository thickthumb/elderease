import { registerAs } from '@nestjs/config';

export default registerAs('agora', () => ({
  appId: process.env.AGORA_APP_ID,
  appCertificate: process.env.AGORA_APP_CERTIFICATE,
  customerKey: process.env.AGORA_CUSTOMER_KEY,
  customerSecret: process.env.AGORA_CUSTOMER_SECRET,
  webhookSecret: process.env.AGORA_WEBHOOK_SECRET,
  recordingRegion: parseInt(process.env.AGORA_RECORDING_REGION ?? '0', 10),
}));