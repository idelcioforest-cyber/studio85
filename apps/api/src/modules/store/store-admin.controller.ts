import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';
import {
  StoreBarcodeSchema,
  StoreCancelInput,
  StoreCancelSchema,
  StoreCategoryInput,
  StoreCategorySchema,
  StoreCouponInput,
  StoreCouponSchema,
  StoreCourierInput,
  StoreCourierSchema,
  StoreDashboardQueryInput,
  StoreDashboardQuerySchema,
  StoreDeliverInput,
  StoreDeliverSchema,
  StoreDeliveryFeeInput,
  StoreDeliveryFeeSchema,
  StoreDispatchInput,
  StoreDispatchSchema,
  StoreOrdersQueryInput,
  StoreOrdersQuerySchema,
  StorePauseInput,
  StorePauseSchema,
  StoreProductInput,
  StoreProductSchema,
  StoreReorderInput,
  StoreReorderSchema,
  StoreSettingsInput,
  StoreSettingsSchema,
  StoreStockMovementInput,
  StoreStockMovementSchema,
  StoreDeliveryPricingInput,
  StoreDeliveryPricingSchema,
  UserRole,
  canManage,
} from '@autowash/shared';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { StoreBarcodeService } from './store-barcode.service';
import { StoreConfigService } from './store-config.service';
import { MAX_PRODUCT_IMAGE_BYTES, StoreCatalogService } from './store-catalog.service';
import { StoreOrdersService } from './store-orders.service';
import { StoreDashboardService } from './store-dashboard.service';
import { StoreCouponsService } from './store-coupons.service';

const ActiveSchema = z.object({ isActive: z.boolean() });

/** Funcionário: só a operação (pedidos, vitrine, estoque e pausa); preço, custo e vendas ficam com o dono */
const OPERATION = [UserRole.ADMIN, UserRole.MANAGER, UserRole.ATTENDANT];

/** Painel da conveniência (separado da lavagem): pedidos, produtos, estoque, entregas, cupons e vendas */
@ApiTags('Conveniência (painel)')
@ApiBearerAuth()
@Roles(UserRole.ADMIN, UserRole.MANAGER)
@Controller('admin/store')
export class StoreAdminController {
  constructor(
    private config: StoreConfigService,
    private catalog: StoreCatalogService,
    private barcodes: StoreBarcodeService,
    private orders: StoreOrdersService,
    private dashboard: StoreDashboardService,
    private coupons: StoreCouponsService,
  ) {}

  // ---------------------------------------------------------------- painel e pedidos

  @Get('dashboard')
  @ApiOperation({ summary: 'Indicadores de vendas do período, com comparação' })
  summary(@Query(new ZodValidationPipe(StoreDashboardQuerySchema)) query: StoreDashboardQueryInput) {
    return this.dashboard.summary(query);
  }

  @Roles(...OPERATION)
  @Get('orders')
  @ApiOperation({ summary: 'Quadro de pedidos: em aberto e os do dia' })
  board(@Query(new ZodValidationPipe(StoreOrdersQuerySchema)) query: StoreOrdersQueryInput) {
    return this.orders.board(query.date);
  }

  @Roles(...OPERATION)
  @Get('orders/:id')
  order(@Param('id', ParseUUIDPipe) id: string) {
    return this.orders.adminGet(id);
  }

  @Roles(...OPERATION)
  @Post('orders/:id/accept')
  accept(@Param('id', ParseUUIDPipe) id: string) {
    return this.orders.accept(id);
  }

  @Roles(...OPERATION)
  @Post('orders/:id/ready')
  ready(@Param('id', ParseUUIDPipe) id: string) {
    return this.orders.ready(id);
  }

  @Roles(...OPERATION)
  @Post('orders/:id/dispatch')
  dispatch(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(StoreDispatchSchema)) body: StoreDispatchInput) {
    return this.orders.dispatch(id, body.courierId);
  }

  @Roles(...OPERATION)
  @Post('orders/:id/arrived')
  arrived(@Param('id', ParseUUIDPipe) id: string) {
    return this.orders.markArrived(id, 'STORE');
  }

  @Roles(...OPERATION)
  @Post('orders/:id/deliver')
  deliver(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(StoreDeliverSchema)) body: StoreDeliverInput) {
    // Concluir sem o código do cliente é decisão do dono ou do gerente
    return this.orders.deliver(id, body, 'STORE', { userId: user.id, canSkipCode: canManage(user.roles) });
  }

  // Sem @Roles(...OPERATION): mudar a taxa de entrega (e devolver dinheiro) é só do dono ou do gerente
  @Post('orders/:id/delivery-fee')
  deliveryFee(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(StoreDeliveryFeeSchema)) body: StoreDeliveryFeeInput) {
    return this.orders.changeDeliveryFee(id, body, user.id);
  }

  @Roles(...OPERATION)
  @Post('orders/:id/cancel')
  cancel(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(StoreCancelSchema)) body: StoreCancelInput) {
    return this.orders.storeCancel(id, body.reason, user.id);
  }

  // ---------------------------------------------------------------- produtos e categorias

  @Roles(...OPERATION)
  @Get('products')
  async products(@CurrentUser() user: AuthenticatedUser) {
    const products = await this.catalog.adminProducts();
    // Funcionário não vê custo nem margem
    return canManage(user.roles) ? products : products.map((p) => ({ ...p, costCents: null, marginPercent: null }));
  }

  @Get('products/barcode/:code')
  @ApiOperation({ summary: 'Procura o código de barras na loja e na base mundial de produtos' })
  barcode(@Param('code', new ZodValidationPipe(StoreBarcodeSchema)) code: string) {
    return this.barcodes.lookup(code);
  }

  @Post('products/:id/image/from-barcode')
  imageFromBarcode(@Param('id', ParseUUIDPipe) id: string) {
    return this.barcodes.importPhoto(id);
  }

  @Post('products')
  createProduct(@CurrentUser() user: AuthenticatedUser, @Body(new ZodValidationPipe(StoreProductSchema)) body: StoreProductInput) {
    return this.catalog.createProduct(body, user.id);
  }

  @Put('products/:id')
  updateProduct(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(StoreProductSchema)) body: StoreProductInput,
  ) {
    return this.catalog.updateProduct(id, body, user.id);
  }

  @Roles(...OPERATION)
  @Patch('products/:id/active')
  setActive(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(ActiveSchema)) body: { isActive: boolean }) {
    return this.catalog.setProductActive(id, body.isActive);
  }

  @Delete('products/:id')
  deleteProduct(@Param('id', ParseUUIDPipe) id: string) {
    return this.catalog.deleteProduct(id);
  }

  @Post('products/:id/image')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_PRODUCT_IMAGE_BYTES, files: 1 } }))
  image(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file?: { buffer: Buffer; size: number }) {
    return this.catalog.setProductImage(id, file);
  }

  @Delete('products/:id/image')
  removeImage(@Param('id', ParseUUIDPipe) id: string) {
    return this.catalog.removeProductImage(id);
  }

  @Roles(...OPERATION)
  @Get('categories')
  categories() {
    return this.catalog.adminCategories();
  }

  @Post('categories')
  createCategory(@Body(new ZodValidationPipe(StoreCategorySchema)) body: StoreCategoryInput) {
    return this.catalog.saveCategory(null, body);
  }

  @Put('categories/:id')
  updateCategory(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(StoreCategorySchema)) body: StoreCategoryInput) {
    return this.catalog.saveCategory(id, body);
  }

  @Delete('categories/:id')
  deleteCategory(@Param('id', ParseUUIDPipe) id: string) {
    return this.catalog.deleteCategory(id);
  }

  @Post('categories/reorder')
  reorder(@Body(new ZodValidationPipe(StoreReorderSchema)) body: StoreReorderInput) {
    return this.catalog.reorderCategories(body);
  }

  // ---------------------------------------------------------------- estoque

  @Roles(...OPERATION)
  @Get('stock')
  async stock(@CurrentUser() user: AuthenticatedUser, @Query('productId') productId?: string) {
    const summary = await this.catalog.stockSummary();
    const movements = await this.catalog.movements(productId || undefined);
    if (canManage(user.roles)) return { summary, movements };
    // Funcionário: quantidades sim, valores pelo custo não
    return { summary: { ...summary, valueCents: null, missingCost: null }, movements: movements.map((m) => ({ ...m, unitCostCents: null })) };
  }

  @Roles(...OPERATION)
  @Post('stock')
  move(@CurrentUser() user: AuthenticatedUser, @Body(new ZodValidationPipe(StoreStockMovementSchema)) body: StoreStockMovementInput) {
    // O custo da mercadoria quem lança é o dono (mexe na margem)
    return this.catalog.addMovement(canManage(user.roles) ? body : { ...body, unitCostCents: null }, user.id);
  }

  // ---------------------------------------------------------------- entregas

  /** Valores da tele por distância de rua (só o dono) */
  @Get('delivery-pricing')
  deliveryPricing() {
    return this.config.adminDeliveryPricing();
  }

  @Put('delivery-pricing')
  updateDeliveryPricing(@Body(new ZodValidationPipe(StoreDeliveryPricingSchema)) body: StoreDeliveryPricingInput) {
    return this.config.updateDeliveryPricing(body);
  }

  @Get('couriers')
  couriers() {
    return this.config.couriers();
  }

  @Post('couriers')
  createCourier(@Body(new ZodValidationPipe(StoreCourierSchema)) body: StoreCourierInput) {
    return this.config.createCourier(body);
  }

  @Put('couriers/:id')
  updateCourier(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(StoreCourierSchema)) body: StoreCourierInput) {
    return this.config.updateCourier(id, body);
  }

  @Post('couriers/:id/link')
  courierLink(@Param('id', ParseUUIDPipe) id: string) {
    return this.config.regenerateCourierLink(id);
  }

  // ---------------------------------------------------------------- cupons

  @Get('coupons')
  couponList() {
    return this.coupons.list();
  }

  @Post('coupons')
  createCoupon(@Body(new ZodValidationPipe(StoreCouponSchema)) body: StoreCouponInput) {
    return this.coupons.create(body);
  }

  @Put('coupons/:id')
  updateCoupon(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(StoreCouponSchema)) body: StoreCouponInput) {
    return this.coupons.update(id, body);
  }

  @Delete('coupons/:id')
  deleteCoupon(@Param('id', ParseUUIDPipe) id: string) {
    return this.coupons.remove(id);
  }

  // ---------------------------------------------------------------- configurações

  @Get('settings')
  settings() {
    return this.config.adminSettings();
  }

  @Put('settings')
  updateSettings(@Body(new ZodValidationPipe(StoreSettingsSchema)) body: StoreSettingsInput) {
    return this.config.updateSettings(body);
  }

  @Roles(...OPERATION)
  @Post('pause')
  pause(@Body(new ZodValidationPipe(StorePauseSchema)) body: StorePauseInput) {
    return this.config.pause(body);
  }

  @Roles(...OPERATION)
  @Post('resume')
  resume() {
    return this.config.resume();
  }
}
