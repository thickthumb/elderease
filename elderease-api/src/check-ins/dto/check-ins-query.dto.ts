import { IsEnum, IsOptional } from 'class-validator';
import { PaginationDto } from '../../common/dto/pagination.dto';

export enum CheckInFilter {
  UPCOMING = 'upcoming',
  HISTORY = 'history',
}

export class CheckInsQueryDto extends PaginationDto {
  @IsOptional()
  @IsEnum(CheckInFilter)
  filter?: CheckInFilter = CheckInFilter.UPCOMING;
}