// No required body fields — the relationship provides all context.
// Kept as a class for future extension (e.g. call type: AUDIO | VIDEO).
import { IsEnum, IsOptional } from 'class-validator';

export enum CallType {
  AUDIO = 'AUDIO',
  VIDEO = 'VIDEO',
}

export class CreateCallDto {
  @IsOptional()
  @IsEnum(CallType)
  callType?: CallType = CallType.AUDIO;
}