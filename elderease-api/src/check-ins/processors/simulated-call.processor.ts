import { Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { CheckInStatus, Role } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { FcmService } from '../../notifications/fcm.service';
import { S3Service, S3Bucket } from '../../storage/s3.service';
import { QUEUE_SIMULATED_CALL, JOB_SIM_CALL_DISPATCH } from '../../common/constants/queues.constants';

interface SimCallJobData {
  checkInId: string;
}

@Processor(QUEUE_SIMULATED_CALL)
export class SimulatedCallProcessor {
  private readonly logger = new Logger(SimulatedCallProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly fcm: FcmService,
    private readonly s3: S3Service,
  ) {}

  @Process(JOB_SIM_CALL_DISPATCH)
  async handleDispatch(job: Job<SimCallJobData>) {
    const { checkInId } = job.data;
    this.logger.log(`Dispatching simulated call for check-in ${checkInId}`);

    const checkIn = await this.prisma.checkIn.findUnique({
      where: { id: checkInId },
      include: {
        audioRecord: true,
        scheduledBy: { select: { displayName: true } },
        relationship: { include: { members: true } },
      },
    });

    if (!checkIn) {
      this.logger.warn(`CheckIn ${checkInId} not found — skipping`);
      return;
    }

    if (checkIn.status !== CheckInStatus.SCHEDULED) {
      this.logger.warn(`CheckIn ${checkInId} has status ${checkIn.status} — skipping`);
      return;
    }

    // Find the parent member of this relationship
    const parentMember = checkIn.relationship.members.find((m) => m.role === Role.PARENT);
    if (!parentMember) {
      this.logger.warn(`No parent found in relationship for check-in ${checkInId}`);
      return;
    }

    // Generate a 15-minute presigned GET URL for the audio
    const audioUrl = await this.s3.getPresignedGetUrl(
      S3Bucket.VOICE_NOTES,
      checkIn.audioRecord.s3Key,
      900, // 15 minutes — enough time for parent to receive and play
    );

    // Send high-priority FCM data push — wakes the parent's device
    await this.fcm.sendToUser(parentMember.userId, {
      type: 'SIMULATED_CALL',
      checkInId,
      audioUrl,
      childName: checkIn.scheduledBy.displayName,
      relationshipId: checkIn.relationshipId,
    });

    // Mark as DELIVERED
    await this.prisma.checkIn.update({
      where: { id: checkInId },
      data: { status: CheckInStatus.DELIVERED, deliveredAt: new Date() },
    });

    this.logger.log(`Simulated call delivered for check-in ${checkInId}`);
  }
}