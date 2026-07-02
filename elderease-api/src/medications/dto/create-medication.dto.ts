import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateMedicationDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name: string;

  @IsString()
  @MinLength(1)
  @MaxLength(60)
  dosage: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  instructions?: string;

  /** HH:MM in 24-hour format, e.g. "08:00" */
  @IsString()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'scheduledTime must be in HH:MM 24-hour format',
  })
  scheduledTime: string;

  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(240)
  gracePeriodMin?: number = 30;
}