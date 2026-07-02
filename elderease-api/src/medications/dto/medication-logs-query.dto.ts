import { IsDateString, IsEnum, IsOptional } from 'class-validator';
import { MedicationStatus } from '@prisma/client';
import { PaginationDto } from '../../common/dto/pagination.dto';

export class MedicationLogsQueryDto extends PaginationDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @IsEnum(MedicationStatus)
  status?: MedicationStatus;
}