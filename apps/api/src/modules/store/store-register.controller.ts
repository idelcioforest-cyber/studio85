import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  StoreCancelInput,
  StoreCancelSchema,
  StoreCounterSaleInput,
  StoreCounterSaleSchema,
  StoreRegisterCloseInput,
  StoreRegisterCloseSchema,
  StoreRegisterMovementInput,
  StoreRegisterMovementSchema,
  StoreRegisterOpenInput,
  StoreRegisterOpenSchema,
  UserRole,
} from '@autowash/shared';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { StoreRegisterService } from './store-register.service';

/** Caixa da conveniência: a equipe opera; cancelar venda e ver os caixas anteriores é do dono */
@ApiTags('Conveniência (caixa)')
@ApiBearerAuth()
@Roles(UserRole.ADMIN, UserRole.MANAGER, UserRole.ATTENDANT)
@Controller('admin/store/register')
export class StoreRegisterController {
  constructor(private register: StoreRegisterService) {}

  @Get()
  @ApiOperation({ summary: 'Caixa aberto agora e o que passou por ele' })
  current(@CurrentUser() user: AuthenticatedUser) {
    return this.register.current(user);
  }

  @Post('open')
  open(@CurrentUser() user: AuthenticatedUser, @Body(new ZodValidationPipe(StoreRegisterOpenSchema)) body: StoreRegisterOpenInput) {
    return this.register.open(body, user);
  }

  @Post('movements')
  @ApiOperation({ summary: 'Reforço de troco ou retirada de dinheiro' })
  move(@CurrentUser() user: AuthenticatedUser, @Body(new ZodValidationPipe(StoreRegisterMovementSchema)) body: StoreRegisterMovementInput) {
    return this.register.move(body, user);
  }

  @Post('close')
  close(@CurrentUser() user: AuthenticatedUser, @Body(new ZodValidationPipe(StoreRegisterCloseSchema)) body: StoreRegisterCloseInput) {
    return this.register.close(body, user);
  }

  @Post('sales')
  @ApiOperation({ summary: 'Venda no balcão' })
  sell(@CurrentUser() user: AuthenticatedUser, @Body(new ZodValidationPipe(StoreCounterSaleSchema)) body: StoreCounterSaleInput) {
    return this.register.sell(body, user);
  }

  @Roles(UserRole.ADMIN, UserRole.MANAGER)
  @Post('sales/:id/cancel')
  cancel(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(StoreCancelSchema)) body: StoreCancelInput) {
    return this.register.cancelSale(id, body.reason, user);
  }

  @Roles(UserRole.ADMIN, UserRole.MANAGER)
  @Get('sessions')
  history() {
    return this.register.history();
  }

  @Roles(UserRole.ADMIN, UserRole.MANAGER)
  @Get('sessions/:id')
  session(@Param('id', ParseUUIDPipe) id: string) {
    return this.register.session(id);
  }
}
