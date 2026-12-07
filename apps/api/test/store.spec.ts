import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../src/prisma/prisma.service';
import { StoreConfigService } from '../src/modules/store/store-config.service';
import { StoreCatalogService } from '../src/modules/store/store-catalog.service';
import { StoreOrdersService } from '../src/modules/store/store-orders.service';
import { StorePaymentsService } from '../src/modules/store/store-payments.service';
import { StoreNotifyService } from '../src/modules/store/store-notify.service';
import { PagarmePaymentsService } from '../src/modules/pagarme/pagarme-payments.service';
import { StoreGeoService } from '../src/modules/store/store-geo.service';
import { StoreRegisterService } from '../src/modules/store/store-register.service';
import { DEFAULT_DELIVERY_PRICING, StoreDeliveryPricingSchema, deliveryFeeForDistance, formatKm, storeOpenState } from '@autowash/shared';

describe('Tele por distância (cálculo e validação)', () => {
  it('R$ 5 até 3 km, R$ 9 acima, e nada além da distância máxima', () => {
    const pricing = { ...DEFAULT_DELIVERY_PRICING };
    expect(deliveryFeeForDistance(0.4, pricing)).toBe(500);
    expect(deliveryFeeForDistance(3, pricing)).toBe(500);
    expect(deliveryFeeForDistance(3.01, pricing)).toBe(900);
    expect(deliveryFeeForDistance(25, pricing)).toBe(900); // sem distância máxima, entrega em qualquer distância
    const limited = { ...pricing, maxKm: 8 };
    expect(deliveryFeeForDistance(8, limited)).toBe(900);
    expect(deliveryFeeForDistance(8.2, limited)).toBeNull();
    const three = { bands: [{ upToKm: 2, feeCents: 0 }, { upToKm: 5, feeCents: 600 }], beyondFeeCents: 1200, maxKm: null };
    expect([1, 4, 7].map((km) => deliveryFeeForDistance(km, three))).toEqual([0, 600, 1200]);
    expect([formatKm(0.42), formatKm(3), formatKm(4.25)]).toEqual(['400 m', '3 km', '4,3 km']);
  });

  it('valores fora de ordem ou distância máxima menor que a faixa são recusados', () => {
    expect(StoreDeliveryPricingSchema.safeParse({ bands: [{ upToKm: 3, feeCents: 500 }], beyondFeeCents: 900, maxKm: null }).success).toBe(true);
    expect(StoreDeliveryPricingSchema.safeParse({ bands: [{ upToKm: 5, feeCents: 500 }, { upToKm: 3, feeCents: 700 }], beyondFeeCents: 900 }).success).toBe(false);
    expect(StoreDeliveryPricingSchema.safeParse({ bands: [{ upToKm: 3, feeCents: 500 }], beyondFeeCents: 900, maxKm: 2 }).success).toBe(false);
    expect(StoreDeliveryPricingSchema.safeParse({ bands: [], beyondFeeCents: 900 }).success).toBe(false);
  });
});

describe('Conveniência (pedido, estoque, cupom, idade e entrega)', () => {
  let prisma: PrismaService;
  let orders: StoreOrdersService;
  const tag = crypto.randomBytes(3).toString('hex');
  const neighborhood = `Bairro Teste ${tag}`;
  const ids = { user: '', address: '', category: '', soda: '', beer: '', courier: '', coupons: [] as string[] };
  let originalSettings: {
    id: string;
    hoursJson: string;
    freeDeliveryAboveCents: number | null;
    minOrderCents: number;
    isOpen: boolean;
    pausedUntil: Date | null;
    ordersEnabled: boolean;
    deliveryBandsJson: string;
    deliveryBeyondFeeCents: number;
    deliveryMaxKm: number | null;
  } | null = null;
  // Mapa simulado: a distância de rua é a que o teste quiser
  let routeKm = 2;
  const fakeGeo = {
    locateAddress: async () => ({ lat: -30.12, lng: -51.23, source: 'ADDRESS' }),
    locateCep: async () => ({ lat: -30.12, lng: -51.23 }),
    route: async () => ({ distanceM: Math.round(routeKm * 1000), durationS: Math.round(routeKm * 150), estimated: false }),
  };

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PrismaService,
        StoreConfigService,
        StoreCatalogService,
        StoreOrdersService,
        // Pagamento pelo app e WhatsApp ficam de fora (só pagamento na entrega no teste)
        { provide: StorePaymentsService, useValue: { onlineAvailable: async () => false, payerOf: async () => null, refundOrder: async () => null, latestFor: async () => null } },
        { provide: StoreNotifyService, useValue: { notify: () => undefined } },
        { provide: PagarmePaymentsService, useValue: { onPaymentChange: () => undefined } },
        { provide: StoreGeoService, useValue: fakeGeo },
        // O caixa tem teste próprio (só existe um aberto por vez no banco)
        { provide: StoreRegisterService, useValue: { recordAppOrder: async () => true } },
      ],
    }).compile();
    prisma = module.get(PrismaService);
    orders = module.get(StoreOrdersService);
    const config = module.get(StoreConfigService);

    // Loja aberta o dia todo durante o teste (a configuração original volta no fim)
    const s = await config.settings();
    originalSettings = {
      id: s.id,
      hoursJson: s.hoursJson,
      freeDeliveryAboveCents: s.freeDeliveryAboveCents,
      minOrderCents: s.minOrderCents,
      isOpen: s.isOpen,
      pausedUntil: s.pausedUntil,
      ordersEnabled: s.ordersEnabled,
      deliveryBandsJson: s.deliveryBandsJson,
      deliveryBeyondFeeCents: s.deliveryBeyondFeeCents,
      deliveryMaxKm: s.deliveryMaxKm,
    };
    await prisma.storeSettings.update({
      where: { id: s.id },
      data: {
        hoursJson: JSON.stringify([0, 1, 2, 3, 4, 5, 6].map((d) => ({ dayOfWeek: d, isOpen: true, open: '00:00', close: '23:59' }))),
        freeDeliveryAboveCents: 5000,
        minOrderCents: 0,
        isOpen: true,
        pausedUntil: null,
        acceptCash: true,
        acceptCardOnDelivery: true,
        deliveryEnabled: true,
        pickupEnabled: true,
        ordersEnabled: true,
        deliveryBandsJson: JSON.stringify([{ upToKm: 3, feeCents: 500 }]),
        deliveryBeyondFeeCents: 900,
        deliveryMaxKm: 8,
      },
    });

    const user = await prisma.user.create({ data: { name: `CLIENTE TESTE ${tag}`, email: `store-${tag}@test.local`, phone: '51999990001', passwordHash: 'x', status: 'ACTIVE' } });
    ids.user = user.id;
    ids.address = (await prisma.address.create({ data: { userId: user.id, street: 'RUA TESTE', number: '1', neighborhood, city: 'Porto Alegre', state: 'RS', postalCode: '91740460' } })).id;
    ids.category = (await prisma.storeCategory.create({ data: { name: `Teste ${tag}`, slug: `teste-${tag}` } })).id;
    ids.soda = (await prisma.storeProduct.create({ data: { categoryId: ids.category, name: `Refri ${tag}`, priceCents: 1000, promoPriceCents: 800, costCents: 500, stockQty: 3, minStock: 1 } })).id;
    ids.beer = (await prisma.storeProduct.create({ data: { categoryId: ids.category, name: `Cerveja ${tag}`, priceCents: 600, costCents: 350, stockQty: 50, isAgeRestricted: true } })).id;
    ids.courier = (await prisma.storeCourier.create({ data: { name: `Entregador ${tag}`, tokenHash: crypto.randomBytes(32).toString('hex') } })).id;
  });

  afterAll(async () => {
    const mine = await prisma.storeOrder.findMany({ where: { userId: ids.user }, select: { id: true } });
    await prisma.storeOrder.deleteMany({ where: { id: { in: mine.map((o) => o.id) } } });
    await prisma.storeProduct.deleteMany({ where: { categoryId: ids.category } });
    await prisma.storeCategory.deleteMany({ where: { id: ids.category } });
    await prisma.storeCourier.deleteMany({ where: { id: ids.courier } });
    await prisma.coupon.deleteMany({ where: { id: { in: ids.coupons } } });
    await prisma.address.deleteMany({ where: { userId: ids.user } });
    await prisma.user.deleteMany({ where: { id: ids.user } });
    if (originalSettings) {
      const { id, ...rest } = originalSettings;
      await prisma.storeSettings.update({ where: { id }, data: rest });
    }
    await prisma.$disconnect();
  });

  const stockOf = async (id: string) => (await prisma.storeProduct.findUniqueOrThrow({ where: { id } })).stockQty;
  const base = () => ({ fulfillment: 'DELIVERY' as const, addressId: ids.address, couponCode: null, notes: null });

  it('1. Sacola: preço da oferta, tele pela distância de rua e entrega grátis acima do valor', async () => {
    const small = await orders.quote(ids.user, { ...base(), items: [{ productId: ids.soda, quantity: 1 }] });
    expect(small.subtotalCents).toBe(800);
    expect(small.deliveryFeeCents).toBe(500);
    expect(small.totalCents).toBe(1300);
    expect(small.distanceKm).toBe(2);
    expect(small.missingForFreeDeliveryCents).toBe(4200);
    // A posição do endereço fica guardada nele
    expect((await prisma.address.findUniqueOrThrow({ where: { id: ids.address } })).geoKey).toBeTruthy();

    routeKm = 4.24;
    const far = await orders.quote(ids.user, { ...base(), items: [{ productId: ids.soda, quantity: 1 }] });
    expect(far.deliveryFeeCents).toBe(900);
    expect(far.zone?.name).toBe('4,2 km');
    routeKm = 9;
    const tooFar = await orders.quote(ids.user, { ...base(), items: [{ productId: ids.soda, quantity: 1 }] });
    expect(tooFar.issues.find((i) => i.code === 'OUT_OF_AREA')?.message).toMatch(/9 km .*até 8 km/);
    routeKm = 2;

    const big = await orders.quote(ids.user, { ...base(), items: [{ productId: ids.beer, quantity: 10 }] });
    expect(big.subtotalCents).toBe(6000);
    expect(big.deliveryFeeCents).toBe(0);
    expect(big.hasAgeRestricted).toBe(true);
  });

  it('2. Cupom percentual com teto, mínimo do pedido e só no primeiro pedido', async () => {
    const c = await prisma.coupon.create({ data: { code: `T${tag}`.toUpperCase(), discountType: 'PERCENTAGE', discountValue: 50, maxDiscountCents: 300, minOrderCents: 1000, firstOrderOnly: true } });
    ids.coupons.push(c.id);
    const low = await orders.quote(ids.user, { ...base(), couponCode: c.code, items: [{ productId: ids.soda, quantity: 1 }] });
    expect(low.coupon?.valid).toBe(false);
    const ok = await orders.quote(ids.user, { ...base(), couponCode: c.code, items: [{ productId: ids.beer, quantity: 3 }] });
    expect(ok.coupon?.valid).toBe(true);
    expect(ok.discountCents).toBe(300);
  });

  it('3. Pedido baixa o estoque e não vende mais do que tem', async () => {
    const created = await orders.create(ids.user, { ...base(), items: [{ productId: ids.soda, quantity: 2 }], paymentMethod: 'CASH', changeForCents: 5000 });
    expect(created.order.status).toBe('PLACED');
    expect(created.order.deliveryCode).toMatch(/^\d{4}$/);
    expect(await stockOf(ids.soda)).toBe(1);
    await expect(orders.create(ids.user, { ...base(), items: [{ productId: ids.soda, quantity: 2 }], paymentMethod: 'CASH' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('4. Bebida alcoólica: exige maioridade declarada, data de nascimento e recusa menor', async () => {
    const order = { ...base(), items: [{ productId: ids.beer, quantity: 2 }], paymentMethod: 'CARD_ON_DELIVERY' as const };
    await expect(orders.create(ids.user, order)).rejects.toBeInstanceOf(BadRequestException);
    await expect(orders.create(ids.user, { ...order, ageConfirmed: true })).rejects.toBeInstanceOf(BadRequestException);
    await expect(orders.create(ids.user, { ...order, ageConfirmed: true, birthDate: '2014-01-01' })).rejects.toBeInstanceOf(ForbiddenException);
    const ok = await orders.create(ids.user, { ...order, ageConfirmed: true, birthDate: '1990-01-01' });
    expect(ok.order.hasAgeRestricted).toBe(true);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: ids.user } })).birthDate).toBe('1990-01-01');
  });

  it('5. Entrega: código errado e sem documento recusam; com o código e o documento conclui e marca pago', async () => {
    const { order } = await orders.create(ids.user, { ...base(), items: [{ productId: ids.beer, quantity: 1 }], paymentMethod: 'CASH', ageConfirmed: true });
    await orders.accept(order.id);
    await orders.dispatch(order.id, ids.courier);
    const code = (await prisma.storeOrder.findUniqueOrThrow({ where: { id: order.id } })).deliveryCode;
    const wrong = code === '0001' ? '0002' : '0001';
    await expect(orders.deliver(order.id, { code: wrong, documentChecked: true }, 'COURIER', { courierId: ids.courier })).rejects.toBeInstanceOf(BadRequestException);
    await expect(orders.deliver(order.id, { code }, 'COURIER', { courierId: ids.courier })).rejects.toBeInstanceOf(BadRequestException);
    await orders.deliver(order.id, { code, documentChecked: true }, 'COURIER', { courierId: ids.courier });
    const done = await prisma.storeOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(done.status).toBe('DELIVERED');
    expect(done.paidAt).not.toBeNull();
    expect(done.documentCheckedAt).not.toBeNull();
    expect(done.courierLat).toBeNull();
  });

  it('6. Cancelar devolve o estoque; o cliente não cancela depois de sair para entrega', async () => {
    const before = await stockOf(ids.beer);
    const { order } = await orders.create(ids.user, { fulfillment: 'PICKUP', addressId: null, couponCode: null, notes: null, items: [{ productId: ids.beer, quantity: 4 }], paymentMethod: 'CASH', ageConfirmed: true });
    expect(await stockOf(ids.beer)).toBe(before - 4);
    await orders.cancelMine(ids.user, order.id);
    expect(await stockOf(ids.beer)).toBe(before);
    const moving = await orders.create(ids.user, { ...base(), items: [{ productId: ids.beer, quantity: 1 }], paymentMethod: 'CASH', ageConfirmed: true });
    await orders.accept(moving.order.id);
    await orders.dispatch(moving.order.id, ids.courier);
    await expect(orders.cancelMine(ids.user, moving.order.id)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('7. Horário: aberta, fechada fora do horário, horário que passa da meia-noite e pausa', () => {
    const hours = [0, 1, 2, 3, 4, 5, 6].map((d) => ({ dayOfWeek: d, isOpen: true, open: '18:00', close: '02:00' }));
    // 2026-11-27 é sexta; horários em São Paulo (UTC-3)
    expect(storeOpenState({ isOpen: true, hours }, new Date('2026-11-27T23:00:00Z')).open).toBe(true); // 20:00
    expect(storeOpenState({ isOpen: true, hours }, new Date('2026-11-28T04:30:00Z')).open).toBe(true); // 01:30 de sábado
    const closed = storeOpenState({ isOpen: true, hours }, new Date('2026-11-28T15:00:00Z')); // 12:00
    expect(closed.open).toBe(false);
    expect(closed.opensLabel).toBe('hoje às 18:00');
    const paused = storeOpenState({ isOpen: true, hours, pausedUntil: new Date('2026-11-28T00:00:00Z') }, new Date('2026-11-27T23:30:00Z'));
    expect(paused.reason).toBe('PAUSED');
    expect(storeOpenState({ isOpen: false, hours }, new Date('2026-11-27T23:00:00Z')).reason).toBe('CLOSED_OWNER');
  });

  it('Vitrine aberta sem pedidos: com a chave desligada, ninguém finaliza (mas dá para montar a sacola)', async () => {
    await prisma.storeSettings.update({ where: { id: originalSettings!.id }, data: { ordersEnabled: false } });
    try {
      const quote = await orders.quote(ids.user, { ...base(), items: [{ productId: ids.beer, quantity: 1 }] });
      expect(quote.subtotalCents).toBe(600);
      expect(quote.issues.map((i) => i.code)).toContain('ORDERS_DISABLED');
      await expect(orders.create(ids.user, { ...base(), items: [{ productId: ids.beer, quantity: 1 }], paymentMethod: 'CASH', changeForCents: null })).rejects.toThrow(
        /ainda não está recebendo pedidos/,
      );
    } finally {
      await prisma.storeSettings.update({ where: { id: originalSettings!.id }, data: { ordersEnabled: true } });
    }
  });

  it('Catálogo importado sem preço: fica fora da vitrine, não liga e não entra na sacola até o dono pôr o preço', async () => {
    const catalog = new StoreCatalogService(prisma);
    const draft = await prisma.storeProduct.create({
      data: { categoryId: ids.category, name: `Importado ${tag}`, priceCents: 0, isActive: false, trackStock: false, imageSource: 'Open Food Facts' },
    });
    await expect(catalog.setProductActive(draft.id, true)).rejects.toThrow(/Coloque o preço/);
    // Mesmo que alguém marque direto no banco, sem preço não aparece nem vende
    await prisma.storeProduct.update({ where: { id: draft.id }, data: { isActive: true } });
    const shown = (await catalog.publicCatalog()).categories.flatMap((c) => c.products).map((p) => p.id);
    expect(shown).not.toContain(draft.id);
    const quote = await orders.quote(ids.user, { ...base(), items: [{ productId: draft.id, quantity: 1 }] });
    expect(quote.lines[0].issue).toBe('UNAVAILABLE');
    expect(quote.subtotalCents).toBe(0);
    // Com preço, liga normalmente; trocar a foto tira o crédito da origem
    await prisma.storeProduct.update({ where: { id: draft.id }, data: { priceCents: 450, isActive: false } });
    const on = await catalog.setProductActive(draft.id, true);
    expect(on.product.isActive).toBe(true);
    const after = await catalog.publicCatalog();
    expect(after.categories.flatMap((c) => c.products).map((p) => p.id)).toContain(draft.id);
  });
});
