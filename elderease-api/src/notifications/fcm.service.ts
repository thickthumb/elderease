import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as admin from 'firebase-admin';
import { PrismaService } from '../prisma/prisma.service';

export interface FcmPayload {
  type: string;
  [key: string]: string;
}

@Injectable()
export class FcmService implements OnModuleInit {
  private readonly logger = new Logger(FcmService.name);
  private app: admin.app.App;

  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  onModuleInit() {
    const serviceAccountPath = this.configService.get<string>(
      'firebase.serviceAccountPath',
    )!;

    // Only initialise once — guard against hot-reload re-init in dev
    if (!admin.apps.length) {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const serviceAccount = require(serviceAccountPath);
      this.app = admin.initializeApp({
        credential: admin.credential.cert(serviceAccount),
      });
    } else {
      this.app = admin.app();
    }

    this.logger.log('Firebase Admin SDK initialized');
  }

  /**
   * Send a data-only FCM push to a specific user identified by their DB userId.
   * Fetches the user's stored fcmToken from the database.
   * Silently skips if the user has no registered token (app not installed / logged out).
   */
  async sendToUser(userId: string, payload: FcmPayload): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { fcmToken: true, displayName: true },
    });

    if (!user?.fcmToken) {
      this.logger.warn(`No FCM token for user ${userId} — skipping push`);
      return;
    }

    await this.sendToToken(user.fcmToken, payload);
  }

  /**
   * Send to a raw FCM device token directly (used when token is already known).
   */
  async sendToToken(fcmToken: string, payload: FcmPayload): Promise<void> {
    // All values in FCM data payloads must be strings
    const data: Record<string, string> = Object.fromEntries(
      Object.entries(payload).map(([k, v]) => [k, String(v)]),
    );

    try {
      const result = await this.app.messaging().send({
        token: fcmToken,
        data,
        android: { priority: 'high' },
        apns: {
          headers: { 'apns-priority': '10' },
          payload: { aps: { contentAvailable: true } },
        },
      });
      this.logger.log(`FCM sent: ${result}`);
    } catch (err: any) {
      // Stale token — don't crash the caller
      if (
        err?.errorInfo?.code === 'messaging/registration-token-not-registered' ||
        err?.errorInfo?.code === 'messaging/invalid-registration-token'
      ) {
        this.logger.warn(`Stale FCM token, invalidating for user`);
        // Optionally clear the token from DB here
        return;
      }
      this.logger.error('FCM send failed', err);
      throw err;
    }
  }

  /**
   * Fan-out to multiple users. Errors on individual tokens are logged but
   * do NOT abort the remaining sends.
   */
  async sendToUsers(userIds: string[], payload: FcmPayload): Promise<void> {
    await Promise.allSettled(userIds.map((id) => this.sendToUser(id, payload)));
  }
}