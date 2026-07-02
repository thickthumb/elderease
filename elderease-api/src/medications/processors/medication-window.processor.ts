import { Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { MedicationStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { FcmService } from '../../notifications/fcm.service';
import { EventsGateway } from '../../notifications/events.gateway';
import { MedicationSchedulerService } from '../medication-scheduler.service';
import { RelationshipsService } from '../../relationships/relationships.service';
import {
  QUEUE_MEDICATION_WINDOW,
  JOB_MED_WINDOW_OPEN,
  JOB_MED_MISSED_CHECK,
} from '../../common/constants/queues.constants';

interface WindowOpenJobData {
  medicationId: string;
}

interface MissedCheckJobData {
  medicationId: string;
  logId: string;
}

@Processor(QUEUE_MEDICATION_WINDOW)
export class MedicationWindowProcessor {
  private readonly logger = new Logger(MedicationWindowProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly fcm: FcmService,
    private readonly events: EventsGateway,
    private readonly scheduler: MedicationSchedulerService,
    private readonly relationships: RelationshipsService,
  ) {}

  /**
   * Fires at scheduledTime daily.
   * Creates a MedicationLog (PENDING) and queues the missed-check job.
   */
  @Process(JOB_MED_WINDOW_OPEN)
  async handleWindowOpen(job: Job<WindowOpenJobData>) {
    const { medicationId } = job.data;
    this.logger.log(`Processing window-open for medication ${medicationId}`);

    const medication = await this.prisma.medication.findUnique({
      where: { id: medicationId },
    });

    if (!medication || !medication.isActive) {
      this.logger.warn(`Medication ${medicationId} not found or inactive — skipping`);
      return;
    }

    const scheduledFor = new Date();
    const [hour, minute] = medication.scheduledTime.split(':').map(Number);
    scheduledFor.setHours(hour, minute, 0, 0);

    // Upsert prevents duplicates if the job fires twice (at-least-once delivery)
    const log = await this.prisma.medicationLog.upsert({
      where: {
        medicationId_scheduledFor: { medicationId, scheduledFor },
      },
      update: {},
      create: { medicationId, scheduledFor, status: MedicationStatus.PENDING },
    });

    await this.scheduler.queueMissedCheck(medicationId, log.id, medication.gracePeriodMin);

    this.logger.log(`Created MedicationLog ${log.id} for medication ${medicationId}`);
  }

  /**
   * Fires at scheduledTime + gracePeriodMin.
   * If the log is still PENDING → transition to MISSED → fan-out alerts to all linked Children.
   */
  @Process(JOB_MED_MISSED_CHECK)
  async handleMissedCheck(job: Job<MissedCheckJobData>) {
    const { logId } = job.data;
    this.logger.log(`Processing missed-check for log ${logId}`);

    const log = await this.prisma.medicationLog.findUnique({
      where: { id: logId },
      include: { medication: true },
    });

    if (!log) {
      this.logger.warn(`MedicationLog ${logId} not found`);
      return;
    }

    if (log.status !== MedicationStatus.PENDING) {
      this.logger.log(`Log ${logId} already ${log.status} — no action`);
      return;
    }

    // Transition to MISSED
    await this.prisma.medicationLog.update({
      where: { id: logId },
      data: { status: MedicationStatus.MISSED, missedAlertSentAt: new Date() },
    });

    // Find all linked Children for this parent relationship
    const relationship = await this.prisma.relationship.findUnique({
      where: { id: log.medication.relationshipId },
      include: { members: true },
    });

    if (!relationship) return;

    // Get the parent's userId from this relationship
    const parentMember = relationship.members.find((m) => m.role === 'PARENT');
    if (!parentMember) return;

    const childIds = await this.relationships.getLinkedChildIds(parentMember.userId);

    const alertPayload = {
      type: 'MEDICATION_MISSED',
      medicationId: log.medication.id,
      medicationName: log.medication.name,
      logId: log.id,
      scheduledFor: log.scheduledFor.toISOString(),
      relationshipId: log.medication.relationshipId,
    };

    // FCM push (for backgrounded/closed app)
    await this.fcm.sendToUsers(childIds, alertPayload);

    // Socket.IO emit (for foregrounded app)
    this.events.emitToUsers(childIds, 'medication:missed', alertPayload);

    this.logger.log(
      `Missed-medication alert sent to ${childIds.length} child(ren) for log ${logId}`,
    );
  }
}