import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { BullModule } from '@nestjs/bull';

// Config namespaces
import appConfig from './config/app.config';
import databaseConfig from './config/database.config';
import jwtConfig from './config/jwt.config';
import redisConfig from './config/redis.config';
import s3Config from './config/s3.config';
import agoraConfig from './config/agora.config';
import firebaseConfig from './config/firebase.config';
import twilioConfig from './config/twilio.config';
import { envValidationSchema } from './config/env.validation';

// Infrastructure modules
import { PrismaModule } from './prisma/prisma.module';
import { StorageModule } from './storage/storage.module';
import { NotificationsModule } from './notifications/notifications.module';

// Feature modules
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { RelationshipsModule } from './relationships/relationships.module';
import { MedicationsModule } from './medications/medications.module';
import { AudioRecordsModule } from './audio-records/audio-records.module';
import { CheckInsModule } from './check-ins/check-ins.module';
import { CallsModule } from './calls/calls.module';
import { WebhooksModule } from './webhooks/webhooks.module';

// Health check
import { AppController } from './app.controller';

@Module({
  imports: [
    // ── Config (global, validates env on startup) ──────────────────────────
    ConfigModule.forRoot({
      isGlobal: true,
      load: [
        appConfig,
        databaseConfig,
        jwtConfig,
        redisConfig,
        s3Config,
        agoraConfig,
        firebaseConfig,
        twilioConfig,
      ],
      validationSchema: envValidationSchema,
      validationOptions: { abortEarly: false },
    }),

    // ── Rate limiting ──────────────────────────────────────────────────────
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }]),

    // ── BullMQ (shared Redis connection) ──────────────────────────────────
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (cfg: ConfigService) => ({
        redis: {
          host: cfg.get<string>('redis.host'),
          port: cfg.get<number>('redis.port'),
        },
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 5000 },
        },
      }),
    }),

    // ── Infrastructure (global) ────────────────────────────────────────────
    PrismaModule,
    StorageModule,
    NotificationsModule,

    // ── Feature modules ───────────────────────────────────────────────────
    AuthModule,
    UsersModule,
    RelationshipsModule,
    MedicationsModule,
    AudioRecordsModule,
    CheckInsModule,
    CallsModule,
    WebhooksModule,
  ],
  controllers: [AppController],
})
export class AppModule {}