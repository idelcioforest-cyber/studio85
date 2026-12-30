import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CustomerListQueryInput, CustomerListQuerySchema, UpdateCustomerInput, UpdateCustomerSchema, UserRole } from '@autowash/shared';
import { Roles } from '../../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { CustomersService } from './customers.service';

/** Clientes do app: só o dono e o gerente veem, corrigem os dados, geram senha provisória e excluem */
@ApiTags('Clientes')
@ApiBearerAuth()
@Roles(UserRole.ADMIN, UserRole.MANAGER)
@Controller('admin/customers')
export class CustomersController {
  constructor(private customers: CustomersService) {}

  @Get()
  @ApiOperation({ summary: 'Clientes do app, com busca por nome, e-mail ou celular' })
  list(@Query(new ZodValidationPipe(CustomerListQuerySchema)) query: CustomerListQueryInput) {
    return this.customers.list(query);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Corrigir nome, e-mail de entrada e celular do cliente' })
  update(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(UpdateCustomerSchema)) body: UpdateCustomerInput) {
    return this.customers.update(id, body);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Excluir cliente (sem histórico: apaga; com histórico: apaga os dados pessoais e mantém pedidos e agendamentos)' })
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.customers.remove(id);
  }

  @Post(':id/password')
  @ApiOperation({ summary: 'Gerar senha provisória para o cliente (mostrada uma vez)' })
  resetPassword(@Param('id', ParseUUIDPipe) id: string) {
    return this.customers.resetPassword(id);
  }
}
