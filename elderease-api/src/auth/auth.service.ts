import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { TwilioService } from './twilio.service';
import { OtpStoreService } from './otp-store.service';
import { VerifyOtpDto } from './dto/verify-otp.dto';
import { JwtPayloadUser } from '../common/decorators/current-user.decorator';

interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

const REFRESH_TOKEN_BYTES_EXPIRY_DAYS = 30;
const MAX_ACTIVE_REFRESH_TOKENS_PER_USER = 5;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly twilioService: TwilioService,
    private readonly otpStore: OtpStoreService,
  ) {}

  async sendOtp(phoneNumber: string): Promise<{ message: string; expiresInSeconds: number }> {
    const allowed = await this.otpStore.checkAndIncrementRateLimit(phoneNumber);
    if (!allowed) {
      throw new BadRequestException(
        'Too many OTP requests for this number. Please try again later.',
      );
    }

    const { expiresInSeconds } = await this.twilioService.sendOtp(phoneNumber);
    return { message: 'OTP sent', expiresInSeconds };
  }

  async verifyOtp(
    dto: VerifyOtpDto,
  ): Promise<{ accessToken: string; refreshToken: string; user: unknown; isNewUser: boolean }> {
    const valid = await this.twilioService.verifyOtp(dto.phoneNumber, dto.otp);
    if (!valid) {
      throw new UnauthorizedException('Invalid or expired OTP');
    }

    let user = await this.prisma.user.findUnique({ where: { phoneNumber: dto.phoneNumber } });
    let isNewUser = false;

    if (!user) {
      if (!dto.role || !dto.displayName) {
        throw new BadRequestException(
          'role and displayName are required when registering a new account',
        );
      }
      user = await this.prisma.user.create({
        data: {
          phoneNumber: dto.phoneNumber,
          role: dto.role,
          displayName: dto.displayName,
        },
      });
      isNewUser = true;
    }

    const tokens = await this.issueTokenPair({
      userId: user.id,
      phoneNumber: user.phoneNumber,
      role: user.role,
    });

    return {
      ...tokens,
      user: {
        id: user.id,
        phoneNumber: user.phoneNumber,
        role: user.role,
        displayName: user.displayName,
      },
      isNewUser,
    };
  }

  private async issueTokenPair(payload: JwtPayloadUser): Promise<TokenPair> {
    const accessToken = this.jwtService.sign(payload, {
      secret: this.configService.get<string>('jwt.accessSecret'),
      expiresIn: this.configService.get<string>('jwt.accessExpiry'),
    });

    const refreshToken = this.jwtService.sign(payload, {
      secret: this.configService.get<string>('jwt.refreshSecret'),
      expiresIn: this.configService.get<string>('jwt.refreshExpiry'),
    });

    const tokenHash = await bcrypt.hash(refreshToken, 10);
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + REFRESH_TOKEN_BYTES_EXPIRY_DAYS);

    await this.enforceDeviceLimit(payload.userId);

    await this.prisma.refreshToken.create({
      data: {
        userId: payload.userId,
        tokenHash,
        expiresAt,
      },
    });

    return { accessToken, refreshToken };
  }

  /** Caps active (non-revoked) refresh tokens per user — see Phase 6 hardening checklist. */
  private async enforceDeviceLimit(userId: string): Promise<void> {
    const activeTokens = await this.prisma.refreshToken.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'asc' },
    });

    if (activeTokens.length >= MAX_ACTIVE_REFRESH_TOKENS_PER_USER) {
      const toRevoke = activeTokens.slice(
        0,
        activeTokens.length - MAX_ACTIVE_REFRESH_TOKENS_PER_USER + 1,
      );
      await this.prisma.refreshToken.updateMany({
        where: { id: { in: toRevoke.map((t) => t.id) } },
        data: { revokedAt: new Date() },
      });
    }
  }

  async refreshTokens(rawRefreshToken: string): Promise<TokenPair> {
    let payload: JwtPayloadUser;
    try {
      payload = this.jwtService.verify(rawRefreshToken, {
        secret: this.configService.get<string>('jwt.refreshSecret'),
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    const candidates = await this.prisma.refreshToken.findMany({
      where: { userId: payload.userId, revokedAt: null, expiresAt: { gt: new Date() } },
    });

    let matched = null;
    for (const candidate of candidates) {
      // eslint-disable-next-line no-await-in-loop
      if (await bcrypt.compare(rawRefreshToken, candidate.tokenHash)) {
        matched = candidate;
        break;
      }
    }

    if (!matched) {
      throw new UnauthorizedException('Refresh token not recognized or already revoked');
    }

    // Rotate: revoke the old one, issue a brand new pair
    await this.prisma.refreshToken.update({
      where: { id: matched.id },
      data: { revokedAt: new Date() },
    });

    return this.issueTokenPair(payload);
  }

  async logout(userId: string, rawRefreshToken: string): Promise<void> {
    const candidates = await this.prisma.refreshToken.findMany({
      where: { userId, revokedAt: null },
    });

    for (const candidate of candidates) {
      // eslint-disable-next-line no-await-in-loop
      if (await bcrypt.compare(rawRefreshToken, candidate.tokenHash)) {
        await this.prisma.refreshToken.update({
          where: { id: candidate.id },
          data: { revokedAt: new Date() },
        });
        return;
      }
    }

    throw new ForbiddenException('Refresh token not recognized');
  }

  async updateFcmToken(userId: string, fcmToken: string): Promise<void> {
    await this.prisma.user.update({ where: { id: userId }, data: { fcmToken } });
  }
}