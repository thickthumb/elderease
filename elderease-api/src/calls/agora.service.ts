import { Injectable, Logger, InternalServerErrorException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios, { AxiosInstance } from 'axios';
// NOTE: `agora-token` ships CommonJS. Import via require() for compatibility.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { RtcTokenBuilder, RtcRole } = require('agora-token');

const TOKEN_EXPIRY_SECONDS = 3600; // 1 hour RTC token validity

export interface AgoraRtcToken {
  token: string;
  uid: number;
  channelName: string;
  expiresAt: number; // Unix timestamp
}

@Injectable()
export class AgoraService {
  private readonly logger = new Logger(AgoraService.name);
  private readonly http: AxiosInstance;
  private readonly appId: string;
  private readonly appCertificate: string;
  private readonly recordingBaseUrl: string;

  constructor(private readonly configService: ConfigService) {
    this.appId = this.configService.get<string>('agora.appId')!;
    this.appCertificate = this.configService.get<string>('agora.appCertificate')!;

    const customerKey = this.configService.get<string>('agora.customerKey')!;
    const customerSecret = this.configService.get<string>('agora.customerSecret')!;
    const credentials = Buffer.from(`${customerKey}:${customerSecret}`).toString('base64');

    this.recordingBaseUrl = `https://api.agora.io/v1/apps/${this.appId}/cloud_recording`;

    this.http = axios.create({
      baseURL: this.recordingBaseUrl,
      headers: {
        Authorization: `Basic ${credentials}`,
        'Content-Type': 'application/json',
      },
    });
  }

  /**
   * Generate an Agora RTC token for a given channel and user.
   * uid is a random uint32 if not provided.
   */
  generateRtcToken(channelName: string, uid?: number): AgoraRtcToken {
    const resolvedUid = uid ?? Math.floor(Math.random() * 2 ** 32);
    const expiresAt = Math.floor(Date.now() / 1000) + TOKEN_EXPIRY_SECONDS;

    const token = RtcTokenBuilder.buildTokenWithUid(
      this.appId,
      this.appCertificate,
      channelName,
      resolvedUid,
      RtcRole.PUBLISHER,
      expiresAt,
    );

    return { token, uid: resolvedUid, channelName, expiresAt };
  }

  /**
   * Step 1 of Agora Cloud Recording lifecycle: acquire a resourceId.
   * https://docs.agora.io/en/cloud-recording/reference/cloud-recording-api-rest
   */
  async acquireRecording(channelName: string, uid: number): Promise<string> {
    try {
      const response = await this.http.post('/resourceid/mode/mix', {
        cname: channelName,
        uid: String(uid),
        clientRequest: {
          resourceExpiredHour: 24,
          scene: 0,
        },
      });

      return response.data.resourceId as string;
    } catch (err: any) {
      this.logger.error('Agora acquire recording failed', err?.response?.data ?? err.message);
      throw new InternalServerErrorException('Failed to acquire Agora recording resource');
    }
  }

  /**
   * Step 2: Start cloud recording.
   * The recording output is directed to our S3 bucket via Agora's vendor config.
   */
  async startRecording(
    resourceId: string,
    channelName: string,
    uid: number,
  ): Promise<string> {
    const region = this.configService.get<number>('agora.recordingRegion') ?? 0;
    const bucket = this.configService.get<string>('s3.recordingsBucket')!;
    const awsKey = this.configService.get<string>('s3.accessKeyId')!;
    const awsSecret = this.configService.get<string>('s3.secretAccessKey')!;

    try {
      const response = await this.http.post(`/resourceid/${resourceId}/mode/mix/start`, {
        cname: channelName,
        uid: String(uid),
        clientRequest: {
          recordingConfig: {
            maxIdleTime: 60,
            streamTypes: 0, // Audio only (0 = audio, 1 = video, 2 = both)
            channelType: 0, // Communication channel
          },
          storageConfig: {
            vendor: 1, // AWS S3
            region,
            bucket,
            accessKey: awsKey,
            secretKey: awsSecret,
            fileNamePrefix: ['recordings'],
          },
        },
      });

      return response.data.sid as string;
    } catch (err: any) {
      this.logger.error('Agora start recording failed', err?.response?.data ?? err.message);
      throw new InternalServerErrorException('Failed to start Agora cloud recording');
    }
  }

  /**
   * Step 3: Stop cloud recording.
   * Triggers Agora to finalise the recording file and call our webhook.
   */
  async stopRecording(
    resourceId: string,
    sid: string,
    channelName: string,
    uid: number,
  ): Promise<void> {
    try {
      await this.http.post(`/resourceid/${resourceId}/sid/${sid}/mode/mix/stop`, {
        cname: channelName,
        uid: String(uid),
        clientRequest: {},
      });
    } catch (err: any) {
      this.logger.error('Agora stop recording failed', err?.response?.data ?? err.message);
      // Don't throw — the call has ended regardless; log and move on
    }
  }
}