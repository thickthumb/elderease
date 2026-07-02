import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { AudioRecordsService } from './audio-records.service';
import { GetUploadUrlDto } from './dto/get-upload-url.dto';
import { CreateAudioRecordDto } from './dto/create-audio-record.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser, JwtPayloadUser } from '../common/decorators/current-user.decorator';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('audio-records')
export class AudioRecordsController {
  constructor(private readonly audioRecordsService: AudioRecordsService) {}

  @Roles(Role.CHILD)
  @Post('upload-url')
  getUploadUrl(@CurrentUser() user: JwtPayloadUser, @Body() dto: GetUploadUrlDto) {
    return this.audioRecordsService.getUploadUrl(user.userId, dto);
  }

  @Roles(Role.CHILD)
  @Post()
  create(@CurrentUser() user: JwtPayloadUser, @Body() dto: CreateAudioRecordDto) {
    return this.audioRecordsService.create(user.userId, dto);
  }

  @Roles(Role.CHILD)
  @Get()
  findAll(@CurrentUser() user: JwtPayloadUser) {
    return this.audioRecordsService.findAll(user.userId);
  }

  // Play URL is accessible by both roles (Child uploaded it, Parent plays it during check-in)
  @Get(':id/play-url')
  getPlayUrl(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayloadUser,
  ) {
    return this.audioRecordsService.getPlayUrl(id, user.userId);
  }

  @Roles(Role.CHILD)
  @Delete(':id')
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayloadUser,
  ) {
    return this.audioRecordsService.remove(id, user.userId);
  }
}