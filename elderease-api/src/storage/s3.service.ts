import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  S3Client,
  DeleteObjectCommand,
  PutObjectCommand,
  GetObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

export enum S3Bucket {
  VOICE_NOTES = 'voiceNotesBucket',
  RECORDINGS = 'recordingsBucket',
}

@Injectable()
export class S3Service {
  private readonly logger = new Logger(S3Service.name);
  private readonly client: S3Client;
  private readonly buckets: Record<S3Bucket, string>;

  constructor(private readonly configService: ConfigService) {
    this.client = new S3Client({
      region: this.configService.get<string>('s3.region'),
      credentials: {
        accessKeyId: this.configService.get<string>('s3.accessKeyId')!,
        secretAccessKey: this.configService.get<string>('s3.secretAccessKey')!,
      },
    });

    this.buckets = {
      [S3Bucket.VOICE_NOTES]: this.configService.get<string>('s3.voiceNotesBucket')!,
      [S3Bucket.RECORDINGS]: this.configService.get<string>('s3.recordingsBucket')!,
    };
  }

  /**
   * Generate a presigned PUT URL for direct client-to-S3 upload.
   * @param bucket   Which logical bucket to target
   * @param key      S3 object key (e.g. "voice-notes/{userId}/{uuid}.m4a")
   * @param contentType  MIME type the client will send (must match the upload request)
   * @param expiresIn    URL validity in seconds (default: 5 min)
   */
  async getPresignedPutUrl(
    bucket: S3Bucket,
    key: string,
    contentType: string,
    expiresIn = 300,
  ): Promise<string> {
    const command = new PutObjectCommand({
      Bucket: this.buckets[bucket],
      Key: key,
      ContentType: contentType,
    });

    return getSignedUrl(this.client, command, { expiresIn });
  }

  /**
   * Generate a presigned GET URL for private object access.
   * @param expiresIn  URL validity in seconds (default: 15 min per API contract)
   */
  async getPresignedGetUrl(
    bucket: S3Bucket,
    key: string,
    expiresIn = 900,
  ): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.buckets[bucket],
      Key: key,
    });

    return getSignedUrl(this.client, command, { expiresIn });
  }

  /**
   * Hard-delete an object from S3.
   * Called by: audio-records DELETE, RecordingPurgeProcessor.
   */
  async deleteObject(bucket: S3Bucket, key: string): Promise<void> {
    try {
      await this.client.send(
        new DeleteObjectCommand({ Bucket: this.buckets[bucket], Key: key }),
      );
      this.logger.log(`Deleted S3 object: ${bucket}/${key}`);
    } catch (err) {
      this.logger.error(`Failed to delete S3 object ${bucket}/${key}`, err as Error);
      throw err;
    }
  }
}