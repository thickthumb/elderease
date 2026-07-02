import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { CheckInsController } from './check-ins.controller';
import { CheckInsService } from './check-ins.service';
import { SimulatedCallProcessor } from './processors/simulated-call.processor';
import { RelationshipsModule } from '../relationships/relationships.module';
import { QUEUE_SIMULATED_CALL } from '../common/constants/queues.constants';

@Module({
  imports: [
    BullModule.registerQueue({ name: QUEUE_SIMULATED_CALL }),
    RelationshipsModule,
  ],
  controllers: [CheckInsController],
  providers: [CheckInsService, SimulatedCallProcessor],
  exports: [CheckInsService],
})
export class CheckInsModule {}