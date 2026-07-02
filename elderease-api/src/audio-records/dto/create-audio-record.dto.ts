import { IsInt, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class CreateAudioRecordDto {
  @IsString()
  @MinLength(1)
  s3Key: string;

  @IsOptional()
  @IsInt()
  durationSeconds?: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  label?: string;
}