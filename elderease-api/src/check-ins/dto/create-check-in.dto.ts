import { IsDateString, IsOptional, IsString, IsUUID } from 'class-validator';

export class CreateCheckInDto {
  @IsUUID()
  audioRecordId: string;

  @IsDateString()
  scheduledFor: string;

  /**
   * Optional iCal RRULE string for recurring check-ins.
   * Example: "FREQ=DAILY;BYHOUR=8;BYMINUTE=0"
   * Omit for one-time check-ins.
   */
  @IsOptional()
  @IsString()
  recurrenceRule?: string;
}