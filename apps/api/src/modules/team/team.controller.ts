import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CreateStaffInput,
  CreateStaffSchema,
  StaffStatusInput,
  StaffStatusSchema,
  UpdateStaffInput,
  UpdateStaffSchema,
  UserRole,
} from '@autowash/shared';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { TeamService } from './team.service';

/** Equipe: o dono cadastra funcionários (sem acesso a preços nem ao faturamento) e acompanha o que fazem */
@ApiTags('Equipe')
@ApiBearerAuth()
@Roles(UserRole.ADMIN, UserRole.MANAGER)
@Controller('admin/team')
export class TeamController {
  constructor(private team: TeamService) {}

  @Get()
  @ApiOperation({ summary: 'Dono, gerente e funcionários, com a última atividade' })
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.team.list(user.roles);
  }

  @Post()
  @ApiOperation({ summary: 'Cadastrar funcionário com senha provisória (mostrada uma vez)' })
  create(@Body(new ZodValidationPipe(CreateStaffSchema)) body: CreateStaffInput) {
    return this.team.create(body);
  }

  @Put(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(UpdateStaffSchema)) body: UpdateStaffInput) {
    return this.team.update(id, body);
  }

  @Post(':id/password')
  @ApiOperation({ summary: 'Gerar nova senha provisória' })
  resetPassword(@Param('id', ParseUUIDPipe) id: string) {
    return this.team.resetPassword(id);
  }

  @Patch(':id/status')
  @ApiOperation({ summary: 'Desativar ou reativar o acesso' })
  setStatus(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(StaffStatusSchema)) body: StaffStatusInput) {
    return this.team.setStatus(id, body.active);
  }

  @Get(':id/activity')
  @ApiOperation({ summary: 'O que a pessoa fez no painel (últimas 40 ações)' })
  activity(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.team.activity(id, user.roles);
  }
}
