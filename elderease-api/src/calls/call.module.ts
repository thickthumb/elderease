import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { CallsController } from './calls.controller';
import { CallsService } from './calls.service';
import { AgoraService } from './agora.service';
import { RecordingPurgeProcessor } from './processors/recording-purge.processor';
import { RelationshipsModule } from '../relationships/relationships.module';
import { QUEUE_RECORDING_PURGE } from '../common/constants/queues.constants';

@Module({
  imports: [
    BullModule.registerQueue({ name: QUEUE_RECORDING_PURGE }),
    RelationshipsModule,
  ],
  controllers: [CallsController],
  providers: [CallsService, AgoraService, RecordingPurgeProcessor],
  exports: [CallsService, AgoraService],
})
export class CallsModule {}