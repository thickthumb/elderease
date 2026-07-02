import { IsEnum } from 'class-validator';

export enum ParentResponse {
  FINE = 'FINE',
  NEED_HELP = 'NEED_HELP',
  CALL_ME = 'CALL_ME',
}

export class RespondCheckInDto {
  @IsEnum(ParentResponse, {
    message: 'response must be one of: FINE, NEED_HELP, CALL_ME',
  })
  response: ParentResponse;
}