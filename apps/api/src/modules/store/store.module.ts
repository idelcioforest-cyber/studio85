import { Module } from '@nestjs/common';
import { PagarmeModule } from '../pagarme/pagarme.module';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { StoreController } from './store.controller';
import { StoreAdminController } from './store-admin.controller';
import { StoreRegisterController } from './store-register.controller';
import { StoreRegisterService } from './store-register.service';
import { StoreConfigService } from './store-config.service';
import { StoreBarcodeService } from './store-barcode.service';
import { StoreCatalogService } from './store-catalog.service';
import { StoreOrdersService } from './store-orders.service';
import { StorePaymentsService } from './store-payments.service';
import { StoreNotifyService } from './store-notify.service';
import { StoreDashboardService } from './store-dashboard.service';
import { StoreCouponsService } from './store-coupons.service';
import { StoreGeoService } from './store-geo.service';

/** Conveniência: loja com tele-entrega, separada da lavagem (usa o mesmo Pagar.me e o mesmo WhatsApp) */
@Module({
  imports: [PagarmeModule, WhatsAppModule],
  controllers: [StoreController, StoreAdminController, StoreRegisterController],
  providers: [
    StoreConfigService,
    StoreCatalogService,
    StoreBarcodeService,
    StoreOrdersService,
    StoreRegisterService,
    StorePaymentsService,
    StoreNotifyService,
    StoreDashboardService,
    StoreCouponsService,
    StoreGeoService,
  ],
})
export class StoreModule {}
