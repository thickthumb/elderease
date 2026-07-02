import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { RelationshipsService } from './relationships.service';
import { CreateRelationshipDto } from './dto/create-relationship.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser, JwtPayloadUser } from '../common/decorators/current-user.decorator';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('relationships')
export class RelationshipsController {
  constructor(private readonly relationshipsService: RelationshipsService) {}

  @Roles(Role.CHILD)
  @Post()
  create(@CurrentUser() user: JwtPayloadUser, @Body() dto: CreateRelationshipDto) {
    return this.relationshipsService.create(user.userId, dto);
  }

  @Get()
  findAll(@CurrentUser() user: JwtPayloadUser) {
    return this.relationshipsService.findAllForUser(user.userId);
  }

  @Get(':id')
  findOne(
    @CurrentUser() user: JwtPayloadUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.relationshipsService.findOneForUser(id, user.userId);
  }

  @Roles(Role.PARENT)
  @Put(':id/accept')
  accept(
    @CurrentUser() user: JwtPayloadUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.relationshipsService.accept(id, user.userId);
  }

  @Put(':id/block')
  block(
    @CurrentUser() user: JwtPayloadUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.relationshipsService.block(id, user.userId);
  }

  @Delete(':id')
  remove(
    @CurrentUser() user: JwtPayloadUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.relationshipsService.remove(id, user.userId);
  }
}