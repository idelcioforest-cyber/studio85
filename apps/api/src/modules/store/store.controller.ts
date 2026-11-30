import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import {
  CardPaymentInput,
  CardPaymentSchema,
  CourierLocationInput,
  CourierLocationSchema,
  CourierProblemInput,
  CourierProblemSchema,
  CreateStoreOrderInput,
  CreateStoreOrderSchema,
  StoreCancelInput,
  StoreCancelSchema,
  StoreChangePaymentInput,
  StoreChangePaymentSchema,
  StoreDeliverInput,
  StoreDeliverSchema,
  StoreQuoteInput,
  StoreQuoteSchema,
  StoreRatingInput,
  StoreRatingSchema,
} from '@autowash/shared';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { StoreConfigService } from './store-config.service';
import { StoreCatalogService } from './store-catalog.service';
import { StoreOrdersService } from './store-orders.service';
import { StorePaymentsService } from './store-payments.service';

/** Conveniência: vitrine pública, pedidos do cliente e o link do entregador */
@ApiTags('Conveniência')
@Controller()
export class StoreController {
  constructor(
    private config: StoreConfigService,
    private catalog: StoreCatalogService,
    private orders: StoreOrdersService,
    private payments: StorePaymentsService,
  ) {}

  // ---------------------------------------------------------------- vitrine (pública)

  @Public()
  @Get('store/info')
  @ApiOperation({ summary: 'Situação da loja (aberta, horário, taxas) para a vitrine' })
  async info() {
    const s = await this.config.settings();
    const zones = (await this.config.zones()).filter((z) => z.isActive);
    return {
      storeName: s.storeName,
      tagline: s.tagline,
      state: this.config.openState(s),
      hours: this.config.hoursOf(s),
      deliveryEnabled: s.deliveryEnabled,
      pickupEnabled: s.pickupEnabled,
      minOrderCents: s.minOrderCents,
      freeDeliveryAboveCents: s.freeDeliveryAboveCents,
      preparationMinutes: s.preparationMinutes,
      // Faixa de taxa e tempo para o topo da vitrine
      delivery: zones.length
        ? {
            minFeeCents: Math.min(...zones.map((z) => z.feeCents)),
            maxFeeCents: Math.max(...zones.map((z) => z.feeCents)),
            etaMinMinutes: s.preparationMinutes + Math.min(...zones.map((z) => z.etaMinMinutes)),
            etaMaxMinutes: s.preparationMinutes + Math.max(...zones.map((z) => z.etaMaxMinutes)),
            neighborhoods: zones.flatMap((z) => z.neighborhoods).sort((a, b) => a.localeCompare(b, 'pt-BR')),
          }
        : null,
      payments: {
        cash: s.acceptCash,
        cardOnDelivery: s.acceptCardOnDelivery,
        pixOnline: s.acceptPixOnline && (await this.payments.onlineAvailable()),
        cardOnline: s.acceptCardOnline && (await this.payments.onlineAvailable()),
      },
      legalName: s.legalName,
      document: s.document,
    };
  }

  @Public()
  @Get('store/catalog')
  @ApiOperation({ summary: 'Produtos à venda por categoria' })
  catalogList() {
    return this.catalog.publicCatalog();
  }

  @Public()
  @Get('store/products/:id/image')
  async productImage(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const image = await this.catalog.productImage(id);
    res.setHeader('Content-Type', image.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // O endereço muda quando a foto muda (?v=), então pode guardar por bastante tempo
    res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
    res.send(image.buffer);
  }

  /** Entregamos no meu CEP? (o cliente pode perguntar antes de entrar) */
  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Get('store/cep/:cep')
  async cep(@Param('cep') cep: string) {
    const info = await this.config.lookupCep(cep);
    if (!info) return { found: false, served: false, zone: null, address: null };
    const zone = await this.config.zoneFor(info.neighborhood);
    const s = await this.config.settings();
    return {
      found: true,
      served: Boolean(zone) && s.deliveryEnabled,
      address: { postalCode: info.postalCode, street: info.street, neighborhood: info.neighborhood, city: info.city, state: info.state },
      zone: zone
        ? { name: zone.name, feeCents: zone.feeCents, etaMinMinutes: s.preparationMinutes + zone.etaMinMinutes, etaMaxMinutes: s.preparationMinutes + zone.etaMaxMinutes }
        : null,
    };
  }

  // ---------------------------------------------------------------- cliente

  @ApiBearerAuth()
  @Post('store/quote')
  @ApiOperation({ summary: 'Prévia da sacola: preços, entrega, cupom e o que impede o pedido' })
  async quote(@CurrentUser() user: AuthenticatedUser, @Body(new ZodValidationPipe(StoreQuoteSchema)) body: StoreQuoteInput) {
    const { _address, ...quote } = await this.orders.quote(user.id, body);
    return quote;
  }

  @ApiBearerAuth()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('store/orders')
  @ApiOperation({ summary: 'Fazer o pedido' })
  create(@CurrentUser() user: AuthenticatedUser, @Body(new ZodValidationPipe(CreateStoreOrderSchema)) body: CreateStoreOrderInput) {
    return this.orders.create(user.id, body);
  }

  @ApiBearerAuth()
  @Get('store/orders/my')
  mine(@CurrentUser() user: AuthenticatedUser) {
    return this.orders.mine(user.id);
  }

  @ApiBearerAuth()
  @Get('store/orders/:id')
  getMine(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.getMine(user.id, id);
  }

  @ApiBearerAuth()
  @Post('store/orders/:id/cancel')
  cancel(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(StoreCancelSchema.partial())) body: Partial<StoreCancelInput>) {
    return this.orders.cancelMine(user.id, id, body.reason);
  }

  @ApiBearerAuth()
  @Post('store/orders/:id/rating')
  rate(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(StoreRatingSchema)) body: StoreRatingInput) {
    return this.orders.rate(user.id, id, body);
  }

  @ApiBearerAuth()
  @Post('store/orders/:id/payment-method')
  changePayment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(StoreChangePaymentSchema)) body: StoreChangePaymentInput,
  ) {
    return this.orders.changePayment(user.id, id, body);
  }

  @ApiBearerAuth()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('store/orders/:id/pay/pix')
  pix(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.payments.pix(user.id, id);
  }

  @ApiBearerAuth()
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  @Post('store/orders/:id/pay/card')
  card(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(CardPaymentSchema)) body: CardPaymentInput) {
    return this.payments.card(user.id, id, body);
  }

  @ApiBearerAuth()
  @Get('store/payments/:paymentId')
  paymentStatus(@CurrentUser() user: AuthenticatedUser, @Param('paymentId', ParseUUIDPipe) paymentId: string) {
    return this.payments.status(user.id, paymentId);
  }

  // ---------------------------------------------------------------- entregador (link sem login)

  @Public()
  @Get('store/courier/:token')
  courierHome(@Param('token') token: string) {
    return this.orders.courierHome(token);
  }

  @Public()
  @Post('store/courier/:token/orders/:id/arrived')
  courierArrived(@Param('token') token: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.courierArrived(token, id);
  }

  @Public()
  // Poucas tentativas por minuto: o código de 4 números não pode ser adivinhado
  @Throttle({ default: { limit: 8, ttl: 60_000 } })
  @Post('store/courier/:token/orders/:id/deliver')
  courierDeliver(@Param('token') token: string, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(StoreDeliverSchema)) body: StoreDeliverInput) {
    return this.orders.courierDeliver(token, id, body);
  }

  @Public()
  @Post('store/courier/:token/orders/:id/problem')
  courierProblem(@Param('token') token: string, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(CourierProblemSchema)) body: CourierProblemInput) {
    return this.orders.courierProblem(token, id, body.reason);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('store/courier/:token/location')
  courierLocation(@Param('token') token: string, @Body(new ZodValidationPipe(CourierLocationSchema)) body: CourierLocationInput) {
    return this.orders.courierLocation(token, body);
  }
}
