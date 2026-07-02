import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';

/**
 * Phase 1 E2E: Auth flow
 * Requires: running Postgres + Redis (docker-compose up -d)
 * Run: npm run test:e2e
 */
describe('Auth (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /v1/health → 200', () => {
    return request(app.getHttpServer()).get('/v1/health').expect(200).expect((res) => {
      expect(res.body.status).toBe('ok');
    });
  });

  it('POST /v1/auth/otp/send → 400 for invalid phone', () => {
    return request(app.getHttpServer())
      .post('/v1/auth/otp/send')
      .send({ phoneNumber: 'not-a-phone' })
      .expect(400);
  });

  it('POST /v1/auth/otp/verify → 401 for wrong OTP', () => {
    return request(app.getHttpServer())
      .post('/v1/auth/otp/verify')
      .send({
        phoneNumber: '+2348012345678',
        otp: '000000',
        role: 'CHILD',
        displayName: 'Test User',
      })
      .expect(401);
  });

  it('GET /v1/users/me → 401 without token', () => {
    return request(app.getHttpServer()).get('/v1/users/me').expect(401);
  });
});