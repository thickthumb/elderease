import { IsPhoneNumber } from 'class-validator';

export class SendOtpDto {
  @IsPhoneNumber(undefined, { message: 'phoneNumber must be a valid E.164 phone number' })
  phoneNumber: string;
}