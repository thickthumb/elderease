import { Module } from '@nestjs/common';
import { AudioRecordsController } from './audio-records.controller';
import { AudioRecordsService } from './audio-records.service';

@Module({
  controllers: [AudioRecordsController],
  providers: [AudioRecordsService],
  exports: [AudioRecordsService],
})
export class AudioRecordsModule {}