import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

const OTP_TTL_SECONDS = 300; // 5 minutes
const RATE_LIMIT_TTL_SECONDS = 3600; // 1 hour
const RATE_LIMIT_MAX_SENDS = 3;

@Injectable()
export class OtpStoreService implements OnModuleDestroy {
  private readonly redis: Redis;

  constructor(configService: ConfigService) {
    this.redis = new Redis({
      host: configService.get<string>('redis.host'),
      port: configService.get<number>('redis.port'),
    });
  }

  async onModuleDestroy() {
    await this.redis.quit();
  }

  private otpKey(phone: string) {
    return `otp:${phone}`;
  }

  private rateLimitKey(phone: string) {
    return `otp:rate:${phone}`;
  }

  /**
   * Returns false if the phone number has exceeded the send-rate limit
   * (max 3 sends per hour, per architecture doc Phase 1 checklist).
   */
  async checkAndIncrementRateLimit(phone: string): Promise<boolean> {
    const key = this.rateLimitKey(phone);
    const count = await this.redis.incr(key);
    if (count === 1) {
      await this.redis.expire(key, RATE_LIMIT_TTL_SECONDS);
    }
    return count <= RATE_LIMIT_MAX_SENDS;
  }

  async setOtp(phone: string, code: string): Promise<void> {
    await this.redis.set(this.otpKey(phone), code, 'EX', OTP_TTL_SECONDS);
  }

  async getOtp(phone: string): Promise<string | null> {
    return this.redis.get(this.otpKey(phone));
  }

  async deleteOtp(phone: string): Promise<void> {
    await this.redis.del(this.otpKey(phone));
  }
}