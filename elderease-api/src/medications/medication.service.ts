import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { MedicationStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RelationshipsService } from '../relationships/relationships.service';
import { MedicationSchedulerService } from './medication-scheduler.service';
import { CreateMedicationDto } from './dto/create-medication.dto';
import { UpdateMedicationDto } from './dto/update-medication.dto';
import { MedicationLogsQueryDto } from './dto/medication-logs-query.dto';

@Injectable()
export class MedicationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly relationships: RelationshipsService,
    private readonly scheduler: MedicationSchedulerService,
  ) {}

  async create(relationshipId: string, userId: string, dto: CreateMedicationDto) {
    await this.relationships.assertMembership(relationshipId, userId);

    const medication = await this.prisma.medication.create({
      data: {
        relationshipId,
        createdByUserId: userId,
        ...dto,
      },
    });

    // Register the daily BullMQ repeatable job
    await this.scheduler.scheduleDailyJob(medication);

    return { medication };
  }

  async findAll(relationshipId: string, userId: string) {
    await this.relationships.assertMembership(relationshipId, userId);

    const medications = await this.prisma.medication.findMany({
      where: { relationshipId, isActive: true },
      orderBy: { scheduledTime: 'asc' },
    });

    return { medications };
  }

  async findOne(relationshipId: string, medicationId: string, userId: string) {
    await this.relationships.assertMembership(relationshipId, userId);

    const medication = await this.prisma.medication.findFirst({
      where: { id: medicationId, relationshipId },
      include: {
        logs: {
          orderBy: { scheduledFor: 'desc' },
          take: 7,
        },
      },
    });

    if (!medication) throw new NotFoundException('Medication not found');

    return { medication };
  }

  async update(
    relationshipId: string,
    medicationId: string,
    userId: string,
    dto: UpdateMedicationDto,
  ) {
    await this.relationships.assertMembership(relationshipId, userId);

    const existing = await this.prisma.medication.findFirst({
      where: { id: medicationId, relationshipId, isActive: true },
    });
    if (!existing) throw new NotFoundException('Medication not found');

    // If schedule time changes, cancel old job and re-register
    if (dto.scheduledTime && dto.scheduledTime !== existing.scheduledTime) {
      await this.scheduler.cancelDailyJob(medicationId, existing.scheduledTime);
    }

    const medication = await this.prisma.medication.update({
      where: { id: medicationId },
      data: dto,
    });

    if (dto.scheduledTime && dto.scheduledTime !== existing.scheduledTime) {
      await this.scheduler.scheduleDailyJob(medication);
    }

    return { medication };
  }

  async remove(relationshipId: string, medicationId: string, userId: string) {
    await this.relationships.assertMembership(relationshipId, userId);

    const medication = await this.prisma.medication.findFirst({
      where: { id: medicationId, relationshipId, isActive: true },
    });
    if (!medication) throw new NotFoundException('Medication not found');

    await this.scheduler.cancelDailyJob(medicationId, medication.scheduledTime);

    await this.prisma.medication.update({
      where: { id: medicationId },
      data: { isActive: false },
    });

    return { message: 'Medication schedule deactivated' };
  }

  async getLogs(relationshipId: string, userId: string, query: MedicationLogsQueryDto) {
    await this.relationships.assertMembership(relationshipId, userId);

    const logs = await this.prisma.medicationLog.findMany({
      where: {
        medication: { relationshipId },
        ...(query.status && { status: query.status }),
        ...(query.from && { scheduledFor: { gte: new Date(query.from) } }),
        ...(query.to && { scheduledFor: { lte: new Date(query.to) } }),
      },
      include: { medication: { select: { name: true, dosage: true } } },
      orderBy: { scheduledFor: 'desc' },
      skip: query.skip,
      take: query.limit,
    });

    return { logs };
  }

  async markDone(logId: string, userId: string) {
    const log = await this.prisma.medicationLog.findUnique({
      where: { id: logId },
      include: { medication: true },
    });

    if (!log) throw new NotFoundException('Medication log not found');

    // Verify the caller is a member of the relationship this log belongs to
    await this.relationships.assertMembership(log.medication.relationshipId, userId);

    if (log.status === MedicationStatus.DONE) {
      throw new BadRequestException('This dose is already marked as done');
    }
    if (log.status === MedicationStatus.MISSED) {
      throw new BadRequestException(
        'This dose is already marked as missed and cannot be reversed',
      );
    }

    const updated = await this.prisma.medicationLog.update({
      where: { id: logId },
      data: {
        status: MedicationStatus.DONE,
        markedDoneAt: new Date(),
        markedDoneByUserId: userId,
      },
    });

    // Cancel the in-flight missed-check BullMQ job
    await this.scheduler.cancelMissedCheck(logId);

    return { log: updated };
  }
}