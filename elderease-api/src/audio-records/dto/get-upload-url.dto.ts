import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

const ALLOWED_AUDIO_TYPES = ['audio/m4a', 'audio/mp4', 'audio/mpeg', 'audio/ogg', 'audio/wav'];

export class GetUploadUrlDto {
  @IsString()
  @MaxLength(200)
  filename: string;

  @IsIn(ALLOWED_AUDIO_TYPES, {
    message: `contentType must be one of: ${ALLOWED_AUDIO_TYPES.join(', ')}`,
  })
  contentType: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(300)
  durationSeconds?: number;
}