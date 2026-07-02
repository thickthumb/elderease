import {
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import { CallsService } from '../calls/calls.service';

// Agora Cloud Recording event type constants
const AGORA_EVENT_CLOUD_RECORDING_FILE_INFOS = 32;

interface AgoraFileInfo {
  fileName: string;
  trackType: string;
}

interface AgoraWebhookPayload {
  eventType: number;
  payload: {
    sid: string;
    fileList?: AgoraFileInfo[];
  };
}

@Injectable()
export class WebhooksService {
  private readonly logger = new Logger(WebhooksService.name);
  private readonly webhookSecret: string;

  constructor(
    private readonly configService: ConfigService,
    private readonly callsService: CallsService,
  ) {
    this.webhookSecret = this.configService.get<string>('agora.webhookSecret')!;
  }

  /**
   * Verify the HMAC-SHA1 signature in the X-Agora-Signature header.
   * Agora signs: HMAC-SHA1( webhookSecret, requestBodyString )
   */
  verifyAgoraSignature(rawBody: Buffer, signature: string): void {
    const expected = crypto
      .createHmac('sha1', this.webhookSecret)
      .update(rawBody)
      .digest('hex');

    // Constant-time comparison prevents timing attacks
    const sigBuffer = Buffer.from(signature, 'hex');
    const expBuffer = Buffer.from(expected, 'hex');

    if (
      sigBuffer.length !== expBuffer.length ||
      !crypto.timingSafeEqual(sigBuffer, expBuffer)
    ) {
      this.logger.warn('Agora webhook signature mismatch');
      throw new UnauthorizedException('Invalid Agora webhook signature');
    }
  }

  async handleAgoraRecordingEvent(payload: AgoraWebhookPayload): Promise<{ received: boolean }> {
    const { eventType, payload: eventPayload } = payload;

    this.logger.log(`Agora webhook event type: ${eventType}, sid: ${eventPayload.sid}`);

    if (eventType === AGORA_EVENT_CLOUD_RECORDING_FILE_INFOS) {
      const files = eventPayload.fileList ?? [];
      const primaryFile = files.find((f) => f.trackType === 'mixed') ?? files[0];

      if (!primaryFile) {
        this.logger.warn(`No files in Agora eventType 32 for sid ${eventPayload.sid}`);
        return { received: true };
      }

      await this.callsService.finaliseRecording(eventPayload.sid, primaryFile.fileName);
      this.logger.log(`Recording finalised: sid=${eventPayload.sid} file=${primaryFile.fileName}`);
    }

    // Other event types (session started, stopped, etc.) are acknowledged but not actioned
    return { received: true };
  }
}