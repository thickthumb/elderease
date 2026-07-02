import { registerAs } from '@nestjs/config';

export default registerAs('s3', () => ({
  region: process.env.AWS_REGION,
  accessKeyId: process.env.AWS_ACCESS_KEY_ID,
  secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  voiceNotesBucket: process.env.S3_VOICE_NOTES_BUCKET,
  recordingsBucket: process.env.S3_RECORDINGS_BUCKET,
}));