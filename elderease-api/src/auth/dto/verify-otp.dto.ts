import { IsEnum, IsOptional, IsPhoneNumber, IsString, Length, MaxLength } from 'class-validator';
import { Role } from '@prisma/client';

export class VerifyOtpDto {
  @IsPhoneNumber(undefined, { message: 'phoneNumber must be a valid E.164 phone number' })
  phoneNumber: string;

  @IsString()
  @Length(4, 8)
  otp: string;

  // Required only when registering for the first time
  @IsOptional()
  @IsEnum(Role)
  role?: Role;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  displayName?: string;
}