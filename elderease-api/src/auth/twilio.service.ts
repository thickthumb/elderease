import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Twilio } from 'twilio';
import * as crypto from 'crypto';
import { OtpStoreService } from './otp-store.service';

/**
 * Wraps OTP delivery. Uses our own Redis-backed code generation + Twilio for
 * raw SMS delivery, rather than Twilio Verify's hosted code store — this keeps
 * verification logic (and the 5-minute TTL) fully in our control.
 *
 * Swap sendSms() for Twilio Verify's API if hosted verification is preferred later.
 */
@Injectable()
export class TwilioService {
  private readonly logger = new Logger(TwilioService.name);
  private readonly client: Twilio;

  constructor(
    private readonly configService: ConfigService,
    private readonly otpStore: OtpStoreService,
  ) {
    this.client = new Twilio(
      this.configService.get<string>('twilio.accountSid'),
      this.configService.get<string>('twilio.authToken'),
    );
  }

  private generateOtp(): string {
    return crypto.randomInt(100000, 999999).toString();
  }

  async sendOtp(phoneNumber: string): Promise<{ expiresInSeconds: number }> {
    const code = this.generateOtp();
    await this.otpStore.setOtp(phoneNumber, code);

    // TODO: wire up real Twilio Verify SID / Messaging Service SID for production
    try {
      await this.client.messages.create({
        to: phoneNumber,
        from: this.configService.get<string>('twilio.verifySid'),
        body: `Your ElderEase verification code is ${code}. It expires in 5 minutes.`,
      });
    } catch (err) {
      this.logger.error(`Failed to send OTP SMS to ${phoneNumber}`, err as Error);
      throw err;
    }

    return { expiresInSeconds: 300 };
  }

  async verifyOtp(phoneNumber: string, submittedCode: string): Promise<boolean> {
    const storedCode = await this.otpStore.getOtp(phoneNumber);
    if (!storedCode || storedCode !== submittedCode) {
      return false;
    }
    await this.otpStore.deleteOtp(phoneNumber);
    return true;
  }
}