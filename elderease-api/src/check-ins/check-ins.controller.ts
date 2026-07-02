import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { CheckInsService } from './check-ins.service';
import { CreateCheckInDto } from './dto/create-check-in.dto';
import { RespondCheckInDto } from './dto/respond-check-in.dto';
import { CheckInsQueryDto } from './dto/check-ins-query.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser, JwtPayloadUser } from '../common/decorators/current-user.decorator';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller()
export class CheckInsController {
  constructor(private readonly checkInsService: CheckInsService) {}

  @Roles(Role.CHILD)
  @Post('relationships/:relId/check-ins')
  create(
    @Param('relId', ParseUUIDPipe) relId: string,
    @CurrentUser() user: JwtPayloadUser,
    @Body() dto: CreateCheckInDto,
  ) {
    return this.checkInsService.create(relId, user.userId, dto);
  }

  @Get('relationships/:relId/check-ins')
  findAll(
    @Param('relId', ParseUUIDPipe) relId: string,
    @CurrentUser() user: JwtPayloadUser,
    @Query() query: CheckInsQueryDto,
  ) {
    return this.checkInsService.findAll(relId, user.userId, query);
  }

  @Get('relationships/:relId/check-ins/:id')
  findOne(
    @Param('relId', ParseUUIDPipe) relId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayloadUser,
  ) {
    return this.checkInsService.findOne(relId, id, user.userId);
  }

  @Roles(Role.CHILD)
  @Delete('relationships/:relId/check-ins/:id')
  remove(
    @Param('relId', ParseUUIDPipe) relId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayloadUser,
  ) {
    return this.checkInsService.remove(relId, id, user.userId);
  }

  @Roles(Role.PARENT)
  @Post('check-ins/:id/respond')
  respond(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayloadUser,
    @Body() dto: RespondCheckInDto,
  ) {
    return this.checkInsService.respond(id, user.userId, dto);
  }
}