import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { MedicationsController } from './medications.controller';
import { MedicationsService } from './medications.service';
import { MedicationSchedulerService } from './medication-scheduler.service';
import { MedicationWindowProcessor } from './processors/medication-window.processor';
import { RelationshipsModule } from '../relationships/relationships.module';
import { QUEUE_MEDICATION_WINDOW } from '../common/constants/queues.constants';

@Module({
  imports: [
    BullModule.registerQueue({ name: QUEUE_MEDICATION_WINDOW }),
    RelationshipsModule,
  ],
  controllers: [MedicationsController],
  providers: [MedicationsService, MedicationSchedulerService, MedicationWindowProcessor],
  exports: [MedicationsService],
})
export class MedicationsModule {}