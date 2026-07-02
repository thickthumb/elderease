import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Role, RelationshipStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { FcmService } from '../notifications/fcm.service';
import { CreateRelationshipDto } from './dto/create-relationship.dto';

@Injectable()
export class RelationshipsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly fcm: FcmService,
  ) {}

  async create(childUserId: string, dto: CreateRelationshipDto) {
    // Verify the target exists and is a PARENT
    const parent = await this.prisma.user.findFirst({
      where: { id: dto.parentUserId, role: Role.PARENT, isActive: true },
    });
    if (!parent) {
      throw new NotFoundException('Parent user not found');
    }

    // Prevent duplicate PENDING/ACTIVE relationships between the same pair
    const existing = await this.prisma.relationship.findFirst({
      where: {
        status: { in: [RelationshipStatus.PENDING, RelationshipStatus.ACTIVE] },
        members: {
          some: { userId: childUserId },
        },
        AND: {
          members: {
            some: { userId: dto.parentUserId },
          },
        },
      },
    });
    if (existing) {
      throw new BadRequestException('A relationship with this parent already exists');
    }

    const relationship = await this.prisma.relationship.create({
      data: {
        members: {
          create: [
            { userId: childUserId, role: Role.CHILD },
            { userId: dto.parentUserId, role: Role.PARENT },
          ],
        },
      },
      include: { members: true },
    });

    // Notify the parent of the incoming request
    const child = await this.prisma.user.findUnique({ where: { id: childUserId } });
    await this.fcm.sendToUser(dto.parentUserId, {
      type: 'RELATIONSHIP_REQUEST',
      relationshipId: relationship.id,
      childName: child?.displayName ?? 'Someone',
    });

    return { relationship };
  }

  async findAllForUser(userId: string) {
    const memberships = await this.prisma.relationshipMember.findMany({
      where: { userId },
      include: {
        relationship: {
          include: { members: { include: { childUser: true } } },
        },
      },
    });

    return memberships.map((m) => m.relationship);
  }

  async findOneForUser(relationshipId: string, userId: string) {
    await this.assertMembership(relationshipId, userId);

    return this.prisma.relationship.findUnique({
      where: { id: relationshipId },
      include: { members: { include: { childUser: true } } },
    });
  }

  async accept(relationshipId: string, parentUserId: string) {
    const rel = await this.prisma.relationship.findUnique({
      where: { id: relationshipId },
      include: { members: true },
    });

    if (!rel) throw new NotFoundException('Relationship not found');

    const isParentMember = rel.members.some(
      (m) => m.userId === parentUserId && m.role === Role.PARENT,
    );
    if (!isParentMember) {
      throw new ForbiddenException('Only the linked parent can accept this request');
    }
    if (rel.status !== RelationshipStatus.PENDING) {
      throw new BadRequestException(`Cannot accept a relationship with status: ${rel.status}`);
    }

    const updated = await this.prisma.relationship.update({
      where: { id: relationshipId },
      data: { status: RelationshipStatus.ACTIVE },
      include: { members: true },
    });

    // Notify all linked children
    const childIds = rel.members.filter((m) => m.role === Role.CHILD).map((m) => m.userId);
    await this.fcm.sendToUsers(childIds, {
      type: 'RELATIONSHIP_ACCEPTED',
      relationshipId,
    });

    return { relationship: updated };
  }

  async block(relationshipId: string, userId: string) {
    await this.assertMembership(relationshipId, userId);

    const updated = await this.prisma.relationship.update({
      where: { id: relationshipId },
      data: { status: RelationshipStatus.BLOCKED },
    });

    return { relationship: updated };
  }

  async remove(relationshipId: string, userId: string) {
    await this.assertMembership(relationshipId, userId);
    await this.prisma.relationship.delete({ where: { id: relationshipId } });
    return { message: 'Relationship removed' };
  }

  /**
   * Shared membership guard used by all scoped sub-routes (medications, check-ins, calls).
   * Throws ForbiddenException if the calling user is not a member of this relationship.
   */
  async assertMembership(relationshipId: string, userId: string): Promise<void> {
    const member = await this.prisma.relationshipMember.findFirst({
      where: { relationshipId, userId },
    });
    if (!member) {
      throw new ForbiddenException('You are not a member of this relationship');
    }
  }

  /**
   * Returns all Child userIds linked to a given Parent in ACTIVE relationships.
   * Used when fanning out missed-medication alerts.
   */
  async getLinkedChildIds(parentUserId: string): Promise<string[]> {
    const memberships = await this.prisma.relationshipMember.findMany({
      where: {
        userId: parentUserId,
        role: Role.PARENT,
        relationship: { status: RelationshipStatus.ACTIVE },
      },
      include: {
        relationship: { include: { members: true } },
      },
    });

    const childIds = new Set<string>();
    for (const m of memberships) {
      for (const member of m.relationship.members) {
        if (member.role === Role.CHILD) {
          childIds.add(member.userId);
        }
      }
    }

    return [...childIds];
  }
}