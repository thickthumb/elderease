import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';

/**
 * Phase 3 E2E: Medication lifecycle
 * Full test requires seeded users + relationship. Stubs shown here.
 */
describe('Medications (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('POST /v1/relationships/:relId/medications → 401 without auth', () => {
    return request(app.getHttpServer())
      .post('/v1/relationships/00000000-0000-0000-0000-000000000000/medications')
      .send({ name: 'Aspirin', dosage: '100mg', scheduledTime: '08:00' })
      .expect(401);
  });

  it('PUT /v1/medications/logs/:logId/done → 401 without auth', () => {
    return request(app.getHttpServer())
      .put('/v1/medications/logs/00000000-0000-0000-0000-000000000000/done')
      .expect(401);
  });

  // TODO Phase 3: seed child + parent + relationship, run full missed-medication lifecycle
});