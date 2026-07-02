import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bull';
import { v4 as uuidv4 } from 'uuid';
import { CallStatus, RecordingStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RelationshipsService } from '../relationships/relationships.service';
import { AgoraService } from './agora.service';
import { FcmService } from '../notifications/fcm.service';
import { S3Service, S3Bucket } from '../storage/s3.service';
import { CreateCallDto } from './dto/create-call.dto';
import { QUEUE_RECORDING_PURGE, JOB_RECORDING_PURGE } from '../common/constants/queues.constants';

const RECORDING_TTL_DAYS = 7;

@Injectable()
export class CallsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly relationships: RelationshipsService,
    private readonly agora: AgoraService,
    private readonly fcm: FcmService,
    private readonly s3: S3Service,
    @InjectQueue(QUEUE_RECORDING_PURGE) private readonly purgeQueue: Queue,
  ) {}

  async initiateCall(relationshipId: string, initiatorUserId: string, _dto: CreateCallDto) {
    await this.relationships.assertMembership(relationshipId, initiatorUserId);

    const relationship = await this.prisma.relationship.findUnique({
      where: { id: relationshipId },
      include: { members: { include: { childUser: true } } },
    });
    if (!relationship) throw new NotFoundException('Relationship not found');

    const channelName = `ee-${uuidv4()}`;
    const { token, uid } = this.agora.generateRtcToken(channelName);

    // Persist the call session
    const callSession = await this.prisma.callSession.create({
      data: {
        relationshipId,
        initiatedByUserId: initiatorUserId,
        agoraChannelName: channelName,
        status: CallStatus.INITIATED,
        startedAt: new Date(),
      },
    });

    // Start Agora Cloud Recording
    try {
      const resourceId = await this.agora.acquireRecording(channelName, uid);
      const sid = await this.agora.startRecording(resourceId, channelName, uid);

      const purgeAt = new Date();
      purgeAt.setDate(purgeAt.getDate() + RECORDING_TTL_DAYS);

      await this.prisma.callRecording.create({
        data: {
          callSessionId: callSession.id,
          agoraResourceId: resourceId,
          agoraSid: sid,
          status: RecordingStatus.RECORDING,
          purgeAt,
        },
      });
    } catch {
      // Recording failure should NOT block the call
    }

    // Notify the other party
    const otherMember = relationship.members.find((m) => m.userId !== initiatorUserId);
    if (otherMember) {
      const initiator = await this.prisma.user.findUnique({
        where: { id: initiatorUserId },
        select: { displayName: true },
      });
      await this.fcm.sendToUser(otherMember.userId, {
        type: 'INCOMING_CALL',
        callId: callSession.id,
        channelName,
        callerName: initiator?.displayName ?? 'Someone',
        agoraAppId: this.agora['appId'],
      });
    }

    return {
      callSession: { id: callSession.id, agoraChannelName: channelName, status: callSession.status },
      agoraToken: token,
      agoraAppId: this.agora['appId'],
      uid,
    };
  }

  async generateToken(callId: string, userId: string) {
    const session = await this.prisma.callSession.findUnique({ where: { id: callId } });
    if (!session) throw new NotFoundException('Call session not found');

    await this.relationships.assertMembership(session.relationshipId, userId);

    if (session.status === CallStatus.ENDED || session.status === CallStatus.FAILED) {
      throw new BadRequestException('Cannot generate token for a completed call');
    }

    const { token, uid } = this.agora.generateRtcToken(session.agoraChannelName);
    return { agoraToken: token, uid, channelName: session.agoraChannelName };
  }

  async endCall(callId: string, userId: string) {
    const session = await this.prisma.callSession.findUnique({
      where: { id: callId },
      include: { recording: true },
    });

    if (!session) throw new NotFoundException('Call session not found');
    await this.relationships.assertMembership(session.relationshipId, userId);

    if (session.status === CallStatus.ENDED) {
      throw new BadRequestException('Call is already ended');
    }

    const endedAt = new Date();
    const durationSeconds = session.startedAt
      ? Math.floor((endedAt.getTime() - session.startedAt.getTime()) / 1000)
      : null;

    const updated = await this.prisma.callSession.update({
      where: { id: callId },
      data: { status: CallStatus.ENDED, endedAt, durationSeconds },
    });

    // Stop Agora Cloud Recording
    if (session.recording?.agoraResourceId && session.recording?.agoraSid) {
      const { token: _t, uid } = this.agora.generateRtcToken(session.agoraChannelName);
      await this.agora.stopRecording(
        session.recording.agoraResourceId,
        session.recording.agoraSid,
        session.agoraChannelName,
        uid,
      );
    }

    return { callSession: updated };
  }

  async findAll(relationshipId: string, userId: string) {
    await this.relationships.assertMembership(relationshipId, userId);

    const sessions = await this.prisma.callSession.findMany({
      where: { relationshipId },
      include: { recording: { select: { status: true, purgeAt: true } } },
      orderBy: { createdAt: 'desc' },
    });

    return { callSessions: sessions };
  }

  async getRecording(callId: string, userId: string) {
    const session = await this.prisma.callSession.findUnique({
      where: { id: callId },
      include: { recording: true },
    });

    if (!session) throw new NotFoundException('Call session not found');
    await this.relationships.assertMembership(session.relationshipId, userId);

    const recording = session.recording;
    if (!recording) throw new NotFoundException('No recording found for this call');

    let playUrl: string | null = null;
    if (recording.status === RecordingStatus.COMPLETED && recording.s3Key) {
      playUrl = await this.s3.getPresignedGetUrl(S3Bucket.RECORDINGS, recording.s3Key, 900);
    }

    return {
      recording: {
        id: recording.id,
        status: recording.status,
        playUrl,
        purgeAt: recording.purgeAt,
      },
    };
  }

  /**
   * Called by the Agora webhook handler (WebhooksService) after eventType 32.
   * Finalises the recording row and queues the 7-day purge job.
   */
  async finaliseRecording(agoraSid: string, s3Key: string): Promise<void> {
    const recording = await this.prisma.callRecording.findFirst({
      where: { agoraSid },
    });

    if (!recording) {
      return; // Webhook may arrive out of order — tolerate gracefully
    }

    const purgeAt = new Date();
    purgeAt.setDate(purgeAt.getDate() + RECORDING_TTL_DAYS);

    await this.prisma.callRecording.update({
      where: { id: recording.id },
      data: { s3Key, status: RecordingStatus.COMPLETED, purgeAt },
    });

    const delayMs = RECORDING_TTL_DAYS * 24 * 60 * 60 * 1000;
    await this.purgeQueue.add(
      JOB_RECORDING_PURGE,
      { callRecordingId: recording.id, s3Key },
      {
        delay: delayMs,
        jobId: `purge:${recording.id}`,
        removeOnComplete: true,
      },
    );
  }
}