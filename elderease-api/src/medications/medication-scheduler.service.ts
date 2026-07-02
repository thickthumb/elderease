import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bull';
import { Medication } from '@prisma/client';
import {
  QUEUE_MEDICATION_WINDOW,
  JOB_MED_WINDOW_OPEN,
  JOB_MED_MISSED_CHECK,
} from '../common/constants/queues.constants';

/**
 * Converts a HH:MM scheduledTime + gracePeriodMin into BullMQ job definitions.
 *
 * Strategy (two-job pattern per architecture doc):
 *  1. Repeatable "window-open" job fires at scheduledTime daily → creates MedicationLog (PENDING)
 *  2. One-off "missed-check" job fires at scheduledTime + gracePeriodMin → if still PENDING → MISSED + alert
 *
 * The missed-check job is queued by the window-open PROCESSOR (not here), because its
 * delay must be computed relative to the actual wall-clock time the window-open job fires.
 * This service handles the repeatable half only.
 */
@Injectable()
export class MedicationSchedulerService {
  private readonly logger = new Logger(MedicationSchedulerService.name);

  constructor(@InjectQueue(QUEUE_MEDICATION_WINDOW) private readonly medQueue: Queue) {}

  /**
   * Schedule a daily repeatable "window-open" job for a medication.
   * Key format: "med-open:{medicationId}" — used to cancel the job later.
   */
  async scheduleDailyJob(medication: Medication): Promise<void> {
    const [hour, minute] = medication.scheduledTime.split(':').map(Number);

    await this.medQueue.add(
      JOB_MED_WINDOW_OPEN,
      { medicationId: medication.id },
      {
        repeat: { cron: `${minute} ${hour} * * *` },
        jobId: this.windowOpenJobId(medication.id),
        removeOnComplete: true,
        removeOnFail: false,
      },
    );

    this.logger.log(
      `Scheduled daily window-open job for medication ${medication.id} at ${medication.scheduledTime}`,
    );
  }

  /**
   * Queue a one-off missed-check job with a delay equal to gracePeriodMin.
   * Called by the window-open processor immediately after creating the MedicationLog.
   */
  async queueMissedCheck(
    medicationId: string,
    logId: string,
    gracePeriodMin: number,
  ): Promise<string> {
    const delayMs = gracePeriodMin * 60 * 1000;

    const job = await this.medQueue.add(
      JOB_MED_MISSED_CHECK,
      { medicationId, logId },
      {
        delay: delayMs,
        jobId: this.missedCheckJobId(logId),
        removeOnComplete: true,
        removeOnFail: false,
      },
    );

    this.logger.log(
      `Queued missed-check for log ${logId} with ${gracePeriodMin}min delay (jobId: ${job.id})`,
    );

    return String(job.id);
  }

  /**
   * Cancel the pending missed-check job when the parent marks the dose as done.
   * If the job has already fired (race condition), the remove call is a no-op.
   */
  async cancelMissedCheck(logId: string): Promise<void> {
    const jobId = this.missedCheckJobId(logId);
    const job = await this.medQueue.getJob(jobId);
    if (job) {
      await job.remove();
      this.logger.log(`Cancelled missed-check job for log ${logId}`);
    }
  }

  /**
   * Cancel the repeatable window-open job.
   * Called when a medication is soft-deleted or its schedule changes.
   */
  async cancelDailyJob(medicationId: string, scheduledTime: string): Promise<void> {
    const [hour, minute] = scheduledTime.split(':').map(Number);
    const cron = `${minute} ${hour} * * *`;

    await this.medQueue.removeRepeatable(JOB_MED_WINDOW_OPEN, { cron });
    this.logger.log(`Cancelled repeatable job for medication ${medicationId}`);
  }

  private windowOpenJobId(medicationId: string) {
    return `med-open:${medicationId}`;
  }

  private missedCheckJobId(logId: string) {
    return `med-missed:${logId}`;
  }
}