import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bull';
import { CheckInStatus, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RelationshipsService } from '../relationships/relationships.service';
import { FcmService } from '../notifications/fcm.service';
import { EventsGateway } from '../notifications/events.gateway';
import { CreateCheckInDto } from './dto/create-check-in.dto';
import { RespondCheckInDto } from './dto/respond-check-in.dto';
import { CheckInsQueryDto, CheckInFilter } from './dto/check-ins-query.dto';
import {
  QUEUE_SIMULATED_CALL,
  JOB_SIM_CALL_DISPATCH,
} from '../common/constants/queues.constants';

@Injectable()
export class CheckInsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly relationships: RelationshipsService,
    private readonly fcm: FcmService,
    private readonly events: EventsGateway,
    @InjectQueue(QUEUE_SIMULATED_CALL) private readonly simCallQueue: Queue,
  ) {}

  async create(relationshipId: string, childUserId: string, dto: CreateCheckInDto) {
    await this.relationships.assertMembership(relationshipId, childUserId);

    // Verify audio record belongs to this child
    const audioRecord = await this.prisma.audioRecord.findFirst({
      where: { id: dto.audioRecordId, uploadedByUserId: childUserId },
    });
    if (!audioRecord) {
      throw new NotFoundException('Audio record not found or does not belong to you');
    }

    const scheduledFor = new Date(dto.scheduledFor);
    if (scheduledFor <= new Date()) {
      throw new BadRequestException('scheduledFor must be a future date');
    }

    const checkIn = await this.prisma.checkIn.create({
      data: {
        relationshipId,
        scheduledById: childUserId,
        audioRecordId: dto.audioRecordId,
        scheduledFor,
        recurrenceRule: dto.recurrenceRule,
      },
    });

    // Queue the BullMQ dispatch job with exact delay
    const delayMs = scheduledFor.getTime() - Date.now();
    await this.simCallQueue.add(
      JOB_SIM_CALL_DISPATCH,
      { checkInId: checkIn.id },
      {
        delay: delayMs,
        jobId: `checkin:${checkIn.id}`,
        removeOnComplete: true,
      },
    );

    // TODO Phase 4: if recurrenceRule is set, parse RRULE and schedule subsequent occurrences

    return { checkIn };
  }

  async findAll(relationshipId: string, userId: string, query: CheckInsQueryDto) {
    await this.relationships.assertMembership(relationshipId, userId);

    const now = new Date();
    const where =
      query.filter === CheckInFilter.UPCOMING
        ? { relationshipId, scheduledFor: { gte: now } }
        : { relationshipId, scheduledFor: { lt: now } };

    const checkIns = await this.prisma.checkIn.findMany({
      where,
      include: { audioRecord: { select: { label: true, durationSeconds: true } } },
      orderBy: { scheduledFor: query.filter === CheckInFilter.UPCOMING ? 'asc' : 'desc' },
      skip: query.skip,
      take: query.limit,
    });

    return { checkIns };
  }

  async findOne(relationshipId: string, checkInId: string, userId: string) {
    await this.relationships.assertMembership(relationshipId, userId);

    const checkIn = await this.prisma.checkIn.findFirst({
      where: { id: checkInId, relationshipId },
      include: { audioRecord: true, scheduledBy: { select: { displayName: true } } },
    });

    if (!checkIn) throw new NotFoundException('Check-in not found');

    return { checkIn };
  }

  async remove(relationshipId: string, checkInId: string, userId: string) {
    await this.relationships.assertMembership(relationshipId, userId);

    const checkIn = await this.prisma.checkIn.findFirst({
      where: { id: checkInId, relationshipId },
    });

    if (!checkIn) throw new NotFoundException('Check-in not found');
    if (checkIn.scheduledById !== userId) {
      throw new ForbiddenException('Only the scheduling child can cancel this check-in');
    }

    // Remove the queued BullMQ job
    const job = await this.simCallQueue.getJob(`checkin:${checkInId}`);
    if (job) await job.remove();

    await this.prisma.checkIn.delete({ where: { id: checkInId } });

    return { message: 'Check-in cancelled' };
  }

  async respond(checkInId: string, parentUserId: string, dto: RespondCheckInDto) {
    const checkIn = await this.prisma.checkIn.findUnique({
      where: { id: checkInId },
      include: { relationship: { include: { members: true } } },
    });

    if (!checkIn) throw new NotFoundException('Check-in not found');

    const isParentMember = checkIn.relationship.members.some(
      (m) => m.userId === parentUserId && m.role === Role.PARENT,
    );
    if (!isParentMember) {
      throw new ForbiddenException('You are not the parent in this check-in relationship');
    }

    if (checkIn.status === CheckInStatus.RESPONDED) {
      throw new BadRequestException('This check-in has already been responded to');
    }

    const updated = await this.prisma.checkIn.update({
      where: { id: checkInId },
      data: {
        status: CheckInStatus.RESPONDED,
        parentResponse: dto.response,
        respondedAt: new Date(),
      },
    });

    // Get all linked children to notify
    const childIds = checkIn.relationship.members
      .filter((m) => m.role === Role.CHILD)
      .map((m) => m.userId);

    const alertPayload = {
      type: 'CHECKIN_RESPONDED',
      checkInId,
      parentResponse: dto.response,
      respondedAt: updated.respondedAt!.toISOString(),
    };

    // FCM for backgrounded children
    await this.fcm.sendToUsers(childIds, alertPayload);

    // Socket.IO for foregrounded children
    this.events.emitToUsers(childIds, 'check-in:response', alertPayload);

    return { checkIn: updated };
  }
}