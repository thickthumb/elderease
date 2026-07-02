import { Injectable, NotFoundException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateUserDto } from './dto/update-user.dto';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async getById(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException('User not found');
    }
    return this.toPublicProfile(user);
  }

  async updateProfile(userId: string, dto: UpdateUserDto) {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: dto,
    });
    return this.toPublicProfile(user);
  }

  /**
   * Used by Children to find a Parent before sending a relationship request.
   * Only ever returns PARENT-role accounts, per the pairing business rule.
   */
  async searchByPhone(phone: string) {
    const user = await this.prisma.user.findFirst({
      where: { phoneNumber: phone, role: Role.PARENT, isActive: true },
    });

    if (!user) {
      throw new NotFoundException('No parent account found for this phone number');
    }

    return {
      id: user.id,
      displayName: user.displayName,
      role: user.role,
      avatarUrl: user.avatarUrl,
    };
  }

  private toPublicProfile(user: {
    id: string;
    phoneNumber: string;
    role: Role;
    displayName: string;
    avatarUrl: string | null;
  }) {
    return {
      id: user.id,
      phoneNumber: user.phoneNumber,
      role: user.role,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
    };
  }
}