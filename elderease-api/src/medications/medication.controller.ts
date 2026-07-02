import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { MedicationsService } from './medications.service';
import { CreateMedicationDto } from './dto/create-medication.dto';
import { UpdateMedicationDto } from './dto/update-medication.dto';
import { MedicationLogsQueryDto } from './dto/medication-logs-query.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CurrentUser, JwtPayloadUser } from '../common/decorators/current-user.decorator';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller()
export class MedicationsController {
  constructor(private readonly medicationsService: MedicationsService) {}

  // ── Relationship-scoped routes ───────────────────────────────────────────

  @Post('relationships/:relId/medications')
  create(
    @Param('relId', ParseUUIDPipe) relId: string,
    @CurrentUser() user: JwtPayloadUser,
    @Body() dto: CreateMedicationDto,
  ) {
    return this.medicationsService.create(relId, user.userId, dto);
  }

  @Get('relationships/:relId/medications')
  findAll(
    @Param('relId', ParseUUIDPipe) relId: string,
    @CurrentUser() user: JwtPayloadUser,
  ) {
    return this.medicationsService.findAll(relId, user.userId);
  }

  @Get('relationships/:relId/medications/logs')
  getLogs(
    @Param('relId', ParseUUIDPipe) relId: string,
    @CurrentUser() user: JwtPayloadUser,
    @Query() query: MedicationLogsQueryDto,
  ) {
    return this.medicationsService.getLogs(relId, user.userId, query);
  }

  @Get('relationships/:relId/medications/:id')
  findOne(
    @Param('relId', ParseUUIDPipe) relId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayloadUser,
  ) {
    return this.medicationsService.findOne(relId, id, user.userId);
  }

  @Put('relationships/:relId/medications/:id')
  update(
    @Param('relId', ParseUUIDPipe) relId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayloadUser,
    @Body() dto: UpdateMedicationDto,
  ) {
    return this.medicationsService.update(relId, id, user.userId, dto);
  }

  @Delete('relationships/:relId/medications/:id')
  remove(
    @Param('relId', ParseUUIDPipe) relId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayloadUser,
  ) {
    return this.medicationsService.remove(relId, id, user.userId);
  }

  // ── Log-level routes (no relId in path, log ID is the key) ──────────────

  @Put('medications/logs/:logId/done')
  markDone(
    @Param('logId', ParseUUIDPipe) logId: string,
    @CurrentUser() user: JwtPayloadUser,
  ) {
    return this.medicationsService.markDone(logId, user.userId);
  }
}