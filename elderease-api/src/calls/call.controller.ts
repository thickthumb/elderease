import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { CallsService } from './calls.service';
import { CreateCallDto } from './dto/create-call.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CurrentUser, JwtPayloadUser } from '../common/decorators/current-user.decorator';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller()
export class CallsController {
  constructor(private readonly callsService: CallsService) {}

  @Post('relationships/:relId/calls')
  initiateCall(
    @Param('relId', ParseUUIDPipe) relId: string,
    @CurrentUser() user: JwtPayloadUser,
    @Body() dto: CreateCallDto,
  ) {
    return this.callsService.initiateCall(relId, user.userId, dto);
  }

  @Get('relationships/:relId/calls')
  findAll(
    @Param('relId', ParseUUIDPipe) relId: string,
    @CurrentUser() user: JwtPayloadUser,
  ) {
    return this.callsService.findAll(relId, user.userId);
  }

  @Put('calls/:callId/end')
  endCall(
    @Param('callId', ParseUUIDPipe) callId: string,
    @CurrentUser() user: JwtPayloadUser,
  ) {
    return this.callsService.endCall(callId, user.userId);
  }

  @Post('calls/:callId/token')
  refreshToken(
    @Param('callId', ParseUUIDPipe) callId: string,
    @CurrentUser() user: JwtPayloadUser,
  ) {
    return this.callsService.generateToken(callId, user.userId);
  }

  @Get('calls/:callId/recording')
  getRecording(
    @Param('callId', ParseUUIDPipe) callId: string,
    @CurrentUser() user: JwtPayloadUser,
  ) {
    return this.callsService.getRecording(callId, user.userId);
  }
}