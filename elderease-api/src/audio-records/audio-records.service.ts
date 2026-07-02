import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { v4 as uuidv4 } from 'uuid';
import { PrismaService } from '../prisma/prisma.service';
import { S3Service, S3Bucket } from '../storage/s3.service';
import { GetUploadUrlDto } from './dto/get-upload-url.dto';
import { CreateAudioRecordDto } from './dto/create-audio-record.dto';

@Injectable()
export class AudioRecordsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly s3: S3Service,
  ) {}

  async getUploadUrl(userId: string, dto: GetUploadUrlDto) {
    const ext = dto.filename.split('.').pop() ?? 'bin';
    const s3Key = `voice-notes/${userId}/${uuidv4()}.${ext}`;

    const uploadUrl = await this.s3.getPresignedPutUrl(
      S3Bucket.VOICE_NOTES,
      s3Key,
      dto.contentType,
      300, // 5 minutes
    );

    return { uploadUrl, s3Key, expiresInSeconds: 300 };
  }

  async create(userId: string, dto: CreateAudioRecordDto) {
    // Validate the s3Key belongs to this user (prefix check)
    if (!dto.s3Key.startsWith(`voice-notes/${userId}/`)) {
      throw new BadRequestException('s3Key does not belong to the authenticated user');
    }

    const record = await this.prisma.audioRecord.create({
      data: {
        uploadedByUserId: userId,
        s3Key: dto.s3Key,
        durationSeconds: dto.durationSeconds,
        label: dto.label,
      },
    });

    return { audioRecord: record };
  }

  async findAll(userId: string) {
    const records = await this.prisma.audioRecord.findMany({
      where: { uploadedByUserId: userId },
      orderBy: { createdAt: 'desc' },
    });

    return { audioRecords: records };
  }

  async getPlayUrl(recordId: string, userId: string) {
    const record = await this.prisma.audioRecord.findUnique({ where: { id: recordId } });

    if (!record) throw new NotFoundException('Audio record not found');

    // Allow access to: the uploader, OR any user in a relationship where this record is used
    const isOwner = record.uploadedByUserId === userId;
    const isLinkedUser = await this.isLinkedToCheckIn(recordId, userId);

    if (!isOwner && !isLinkedUser) {
      throw new ForbiddenException('You do not have access to this audio record');
    }

    const playUrl = await this.s3.getPresignedGetUrl(S3Bucket.VOICE_NOTES, record.s3Key, 900);

    return { playUrl, expiresInSeconds: 900 };
  }

  async remove(recordId: string, userId: string) {
    const record = await this.prisma.audioRecord.findUnique({ where: { id: recordId } });

    if (!record) throw new NotFoundException('Audio record not found');
    if (record.uploadedByUserId !== userId) {
      throw new ForbiddenException('You can only delete your own audio records');
    }

    await this.prisma.audioRecord.delete({ where: { id: recordId } });
    await this.s3.deleteObject(S3Bucket.VOICE_NOTES, record.s3Key);

    return { message: 'Audio record deleted' };
  }

  private async isLinkedToCheckIn(audioRecordId: string, userId: string): Promise<boolean> {
    const checkIn = await this.prisma.checkIn.findFirst({
      where: {
        audioRecordId,
        relationship: { members: { some: { userId } } },
      },
    });
    return !!checkIn;
  }
}