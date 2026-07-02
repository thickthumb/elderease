import { Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { RecordingStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { S3Service, S3Bucket } from '../../storage/s3.service';
import { QUEUE_RECORDING_PURGE, JOB_RECORDING_PURGE } from '../../common/constants/queues.constants';

interface RecordingPurgeJobData {
  callRecordingId: string;
  s3Key: string;
}

@Processor(QUEUE_RECORDING_PURGE)
export class RecordingPurgeProcessor {
  private readonly logger = new Logger(RecordingPurgeProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly s3: S3Service,
  ) {}

  @Process(JOB_RECORDING_PURGE)
  async handlePurge(job: Job<RecordingPurgeJobData>) {
    const { callRecordingId, s3Key } = job.data;
    this.logger.log(`Purging recording ${callRecordingId} (key: ${s3Key})`);

    const recording = await this.prisma.callRecording.findUnique({
      where: { id: callRecordingId },
    });

    if (!recording) {
      this.logger.warn(`CallRecording ${callRecordingId} not found — skipping purge`);
      return;
    }

    if (recording.status === RecordingStatus.PURGED) {
      this.logger.log(`Recording ${callRecordingId} already purged — no-op`);
      return;
    }

    try {
      await this.s3.deleteObject(S3Bucket.RECORDINGS, s3Key);
    } catch (err) {
      // Log but don't fail the job — S3 may have already cleaned up via lifecycle rule
      this.logger.warn(`S3 delete for ${s3Key} failed (may already be gone): ${err}`);
    }

    await this.prisma.callRecording.update({
      where: { id: callRecordingId },
      data: { status: RecordingStatus.PURGED, purgedAt: new Date() },
    });

    this.logger.log(`Recording ${callRecordingId} marked PURGED`);
  }
}