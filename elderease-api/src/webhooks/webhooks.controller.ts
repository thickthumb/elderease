import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Post,
  RawBodyRequest,
  Req,
} from '@nestjs/common';
import { Request } from 'express';
import { WebhooksService } from './webhooks.service';

@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly webhooksService: WebhooksService) {}

  /**
   * Agora Cloud Recording event sink.
   * Uses rawBody (populated by NestJS rawBody option) for signature verification.
   * No JwtAuthGuard here — Agora authenticates via HMAC signature instead.
   */
  @Post('agora/recording')
  @HttpCode(200)
  handleAgoraRecording(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-agora-signature') signature: string,
    @Body() payload: Record<string, unknown>,
  ) {
    if (req.rawBody && signature) {
      this.webhooksService.verifyAgoraSignature(req.rawBody, signature);
    }

    return this.webhooksService.handleAgoraRecordingEvent(
      payload as Parameters<WebhooksService['handleAgoraRecordingEvent']>[0],
    );
  }
}