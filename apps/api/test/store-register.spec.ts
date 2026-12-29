import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import * as crypto from 'crypto';
import { StoreCounterPayment, StoreRegisterMovementSchema } from '@autowash/shared';
import { PrismaService } from '../src/prisma/prisma.service';
import { StoreCatalogService } from '../src/modules/store/store-catalog.service';
import { StoreConfigService } from '../src/modules/store/store-config.service';
import { StoreDashboardService } from '../src/modules/store/store-dashboard.service';
import { StoreGeoService } from '../src/modules/store/store-geo.service';
import { StoreNotifyService } from '../src/modules/store/store-notify.service';
import { StoreOrdersService } from '../src/modules/store/store-orders.service';
import { StorePaymentsService } from '../src/modules/store/store-payments.service';
import { AUTO_CLOSE_NOTE, StoreRegisterService, registerMidnight } from '../src/modules/store/store-register.service';
import { PagarmePaymentsService } from '../src/modules/pagarme/pagarme-payments.service';

describe('Caixa da conveniência (venda no balcão, retirada, fechamento)', () => {
  let prisma: PrismaService;
  let register: StoreRegisterService;
  let orders: StoreOrdersService;
  let dashboard: StoreDashboardService;
  const tag = crypto.randomBytes(3).toString('hex');
  const ids = { owner: '', employee: '', client: '', category: '', water: '', beer: '', ice: '', unpriced: '' };
  const sessions: string[] = [];
  let parked: string | null = null;
  let owner: { id: string; roles: string[] };
  let employee: { id: string; roles: string[] };

  const sale = (items: [string, number][], total: number, extra: Record<string, unknown> = {}) => ({
    saleId: crypto.randomUUID() as string,
    items: items.map(([productId, quantity]) => ({ productId, quantity })),
    paymentMethod: 'CASH' as StoreCounterPayment,
    expectedTotalCents: total,
    discountCents: 0,
    ...extra,
  });
  const stock = async (id: string) => (await prisma.storeProduct.findUniqueOrThrow({ where: { id } })).stockQty;
  const current = async (user = owner) => (await register.current(user)).session!;
  const openWith = async (openingCents: number, user = owner) => {
    await register.open({ openingCents }, user);
    const session = await current();
    sessions.push(session.id);
    return session;
  };

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PrismaService,
        StoreConfigService,
        StoreCatalogService,
        StoreOrdersService,
        StoreRegisterService,
        StoreDashboardService,
        { provide: StorePaymentsService, useValue: { onlineAvailable: async () => false, payerOf: async () => null, refundOrder: async () => null, latestFor: async () => null } },
        { provide: StoreNotifyService, useValue: { notify: () => undefined } },
        { provide: PagarmePaymentsService, useValue: { onPaymentChange: () => undefined } },
        { provide: StoreGeoService, useValue: {} },
      ],
    }).compile();
    prisma = module.get(PrismaService);
    register = module.get(StoreRegisterService);
    orders = module.get(StoreOrdersService);
    dashboard = module.get(StoreDashboardService);

    // Um caixa aberto no banco de desenvolvimento fica guardado e volta no fim
    const open = await prisma.storeCashSession.findUnique({ where: { openKey: 'OPEN' } });
    if (open) {
      parked = open.id;
      await prisma.storeCashSession.update({ where: { id: open.id }, data: { openKey: null } });
    }
    const user = (name: string) => prisma.user.create({ data: { name: `${name} ${tag}`, email: `${name.toLowerCase()}-${tag}@test.local`, passwordHash: 'x', status: 'ACTIVE' } });
    ids.owner = (await user('DONO')).id;
    ids.employee = (await user('FUNCIONARIO')).id;
    ids.client = (await user('CLIENTE')).id;
    owner = { id: ids.owner, roles: ['ADMIN'] };
    employee = { id: ids.employee, roles: ['ATTENDANT'] };
    ids.category = (await prisma.storeCategory.create({ data: { name: `Caixa ${tag}`, slug: `caixa-${tag}` } })).id;
    const product = (data: Record<string, unknown>) =>
      prisma.storeProduct.create({ data: { categoryId: ids.category, priceCents: 0, ...data } as never });
    // Fora da vitrine de propósito: no balcão vale o preço, não a vitrine
    ids.water = (await product({ name: `Agua ${tag}`, priceCents: 400, promoPriceCents: 300, costCents: 100, stockQty: 10, isActive: false })).id;
    ids.beer = (await product({ name: `Cerveja ${tag}`, priceCents: 700, costCents: 400, stockQty: 2, isAgeRestricted: true, isActive: false })).id;
    ids.ice = (await product({ name: `Gelo ${tag}`, priceCents: 1000, trackStock: false })).id;
    ids.unpriced = (await product({ name: `Sem preco ${tag}`, isActive: false })).id;
  });

  afterAll(async () => {
    await prisma.storeCashSession.deleteMany({ where: { id: { in: sessions } } });
    await prisma.storeOrder.deleteMany({ where: { OR: [{ soldById: { in: [ids.owner, ids.employee] } }, { userId: ids.client }] } });
    await prisma.storeProduct.deleteMany({ where: { categoryId: ids.category } });
    await prisma.storeCategory.deleteMany({ where: { id: ids.category } });
    await prisma.user.deleteMany({ where: { id: { in: [ids.owner, ids.employee, ids.client] } } });
    if (parked) await prisma.storeCashSession.update({ where: { id: parked }, data: { openKey: 'OPEN' } });
    await prisma.$disconnect();
  });

  afterEach(async () => {
    await prisma.storeCashSession.updateMany({ where: { id: { in: sessions }, openKey: 'OPEN' }, data: { openKey: null, closedAt: new Date() } });
  });

  it('1. Com o caixa fechado não vende; só um caixa aberto por vez', async () => {
    await expect(register.sell(sale([[ids.water, 1]], 300), employee)).rejects.toThrow('O caixa está fechado');
    await openWith(5000);
    await expect(register.open({ openingCents: 100 }, employee)).rejects.toBeInstanceOf(ConflictException);
  });

  it('2. Venda: preço da oferta, troco, baixa do estoque com quem vendeu, e produto fora da vitrine também vende', async () => {
    await openWith(5000);
    const before = await stock(ids.water);
    const { sale: done } = await register.sell(sale([[ids.water, 2], [ids.ice, 1], [ids.water, 1]], 1900, { receivedCents: 2000 }), employee);
    expect(done).toMatchObject({ totalCents: 1900, changeCents: 100 });
    expect(await stock(ids.water)).toBe(before - 3);
    const order = await prisma.storeOrder.findUniqueOrThrow({ where: { id: done.id }, include: { items: true, stockMovements: true } });
    expect(order).toMatchObject({ status: 'DELIVERED', fulfillment: 'COUNTER', userId: null, soldById: ids.employee, costCents: 300 });
    expect(order.paidAt).not.toBeNull();
    expect(order.items).toHaveLength(2);
    // Gelo não controla estoque: só a água baixa
    expect(order.stockMovements.map((m) => [m.productId, m.quantity, m.userId])).toEqual([[ids.water, -3, ids.employee]]);
  });

  it('3. Recusa: sem preço, total que mudou, dinheiro que não cobre, +18 sem confirmar e desconto do funcionário', async () => {
    await openWith(0);
    await expect(register.sell(sale([[ids.unpriced, 1]], 0), owner)).rejects.toThrow('sem preço');
    await expect(register.sell(sale([[ids.water, 1]], 400), owner)).rejects.toThrow('O preço mudou');
    await expect(register.sell(sale([[ids.water, 1]], 300, { receivedCents: 200 }), owner)).rejects.toThrow('Faltam');
    await expect(register.sell(sale([[ids.beer, 1]], 700), owner)).rejects.toThrow('18 anos');
    await expect(register.sell(sale([[ids.water, 1]], 200, { discountCents: 100 }), employee)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(register.sell(sale([[ids.water, 1]], 0, { discountCents: 300 }), owner)).rejects.toBeInstanceOf(BadRequestException);
    const ok = await register.sell(sale([[ids.water, 1]], 200, { discountCents: 100 }), owner);
    expect(ok.sale.totalCents).toBe(200);
    expect((await current()).entries).toHaveLength(1);
  });

  it('4. Clique duplo e reenvio não vendem duas vezes; reenvio com outro pagamento avisa que já entrou', async () => {
    await openWith(0);
    const before = await stock(ids.water);
    const same = sale([[ids.water, 1]], 300);
    const results = await Promise.all([register.sell(same, owner), register.sell(same, owner), register.sell(same, owner)]);
    expect(new Set(results.map((r) => r.sale.code)).size).toBe(1);
    expect(await stock(ids.water)).toBe(before - 1);
    expect((await current()).entries).toHaveLength(1);
    await expect(register.sell({ ...same, paymentMethod: 'PIX_COUNTER' }, owner)).rejects.toThrow('já entrou no caixa');
  });

  it('5. Vendeu mais do que o sistema tinha: a venda passa, o saldo fica negativo e a entrada acerta', async () => {
    await openWith(0);
    const before = await stock(ids.beer);
    await register.sell(sale([[ids.beer, before + 1]], 700 * (before + 1), { ageConfirmed: true, paymentMethod: 'DEBIT_COUNTER' }), owner);
    expect(await stock(ids.beer)).toBe(-1);
    const catalog = new StoreCatalogService(prisma);
    await catalog.addMovement({ productId: ids.beer, type: 'PURCHASE', quantity: 1, unitCostCents: null, reason: null } as never, ids.owner);
    expect(await stock(ids.beer)).toBe(0);
  });

  it('6. Retirada pede motivo e não passa do que há em dinheiro; reforço soma', async () => {
    expect(StoreRegisterMovementSchema.safeParse({ type: 'WITHDRAWAL', amountCents: 100 }).success).toBe(false);
    expect(StoreRegisterMovementSchema.safeParse({ type: 'SUPPLY', amountCents: 100 }).success).toBe(true);
    await openWith(1000);
    // Cartão não vira dinheiro na gaveta
    await register.sell(sale([[ids.ice, 5]], 5000, { paymentMethod: 'CREDIT_COUNTER' }), owner);
    await expect(register.move({ type: 'WITHDRAWAL', amountCents: 1001, reason: 'Banco' }, employee)).rejects.toBeInstanceOf(BadRequestException);
    await register.move({ type: 'SUPPLY', amountCents: 500, reason: null }, employee);
    await register.move({ type: 'WITHDRAWAL', amountCents: 1200, reason: 'Banco' }, employee);
    expect((await current()).summary).toMatchObject({ expectedCents: 300, suppliesCents: 500, withdrawalsCents: 1200, soldCents: 5000 });
  });

  it('7. Fechamento: esperado x contado para o dono; o funcionário conta sem ver os totais', async () => {
    await openWith(2000, employee);
    await register.sell(sale([[ids.water, 2]], 600, { receivedCents: 1000 }), employee);
    await register.sell(sale([[ids.ice, 1]], 1000, { paymentMethod: 'PIX_COUNTER' }), employee);
    expect((await current(employee)).summary).toBeNull();
    const closed = await register.close({ countedCents: 2500, note: 'Faltou moeda' }, employee);
    expect(closed.session.summary).toBeNull();
    expect((await register.current(owner)).session).toBeNull();
    const report = await register.session(closed.session.id);
    expect(report.summary).toMatchObject({ expectedCents: 2600, differenceCents: -100, soldCents: 1600, salesCount: 2, cashSalesCents: 600 });
    expect((await register.history()).find((h) => h.id === report.id)).toMatchObject({ differenceCents: -100, soldCents: 1600, closeNote: 'Faltou moeda' });
    await expect(register.close({ countedCents: 0, note: null }, owner)).rejects.toThrow('O caixa está fechado');
  });

  it('8. Cancelar a venda devolve o estoque e o dinheiro sai do caixa aberto agora (não mexe no que já fechou)', async () => {
    await openWith(1000);
    const before = await stock(ids.water);
    const { sale: done } = await register.sell(sale([[ids.water, 2]], 600), owner);
    const first = await register.close({ countedCents: 1600, note: null }, owner);
    await expect(register.cancelSale(done.id, 'Cliente desistiu', owner)).rejects.toThrow('Abra o caixa');

    await openWith(1600);
    await register.cancelSale(done.id, 'Cliente desistiu', owner);
    expect(await stock(ids.water)).toBe(before);
    expect((await current()).summary).toMatchObject({ expectedCents: 1000, cashRefundsCents: 600 });
    expect((await register.session(first.session.id)).summary).toMatchObject({ expectedCents: 1600, differenceCents: 0 });
    await expect(register.cancelSale(done.id, 'De novo', owner)).rejects.toThrow('já foi cancelada');
  });

  it('9. Pedido do app pago na retirada entra no caixa aberto; com o caixa fechado conclui e avisa', async () => {
    const pickup = () =>
      prisma.storeOrder.create({
        data: {
          code: `T-${crypto.randomBytes(4).toString('hex')}`,
          userId: ids.client,
          status: 'READY',
          fulfillment: 'PICKUP',
          paymentMethod: 'CASH',
          customerName: 'Cliente',
          subtotalCents: 1500,
          totalCents: 1500,
          deliveryCode: '2468',
          etaMinMinutes: 5,
          etaMaxMinutes: 10,
          placedAt: new Date(),
        },
      });
    await openWith(0);
    await orders.deliver((await pickup()).id, { skipCode: true }, 'STORE', { userId: ids.employee });
    expect((await current()).summary).toMatchObject({ cashAppCents: 1500, expectedCents: 1500 });
    await register.close({ countedCents: 1500, note: null }, owner);
    const late = await orders.deliver((await pickup()).id, { skipCode: true }, 'STORE', { userId: ids.employee });
    expect(late.message).toContain('ficaram fora do caixa');
  });

  it('10. Painel: a venda de balcão conta no faturamento, mas não vira cliente nem aparece no quadro de pedidos', async () => {
    await openWith(0);
    const before = await dashboard.summary({ period: 'today' });
    const { sale: done } = await register.sell(sale([[ids.ice, 3]], 3000), owner);
    const after = await dashboard.summary({ period: 'today' });
    expect(after.kpis.revenueCents - before.kpis.revenueCents).toBeGreaterThanOrEqual(3000);
    expect(after.fulfillment.some((f) => f.label === 'COUNTER')).toBe(true);
    expect(after.customers.top.some((c) => c.name === 'Balcão')).toBe(false);
    expect((await orders.board()).orders.some((o) => o.id === done.id)).toBe(false);
  });

  it('11. Caixa esquecido aberto fecha sozinho à meia-noite, sem contagem; quem contava logo depois ainda fecha a conta', async () => {
    const session = await openWith(1000);
    await register.sell(sale([[ids.ice, 1]], 1000), owner);
    // O caixa "abriu ontem"
    const opened = new Date(Date.now() - 26 * 3_600_000);
    await prisma.storeCashSession.update({ where: { id: session.id }, data: { openedAt: opened } });
    const midnight = registerMidnight(opened);
    expect(midnight.getTime()).toBeGreaterThan(opened.getTime());
    expect(midnight.getTime() - opened.getTime()).toBeLessThanOrEqual(24 * 3_600_000);
    // Um segundo antes da meia-noite segue aberto
    expect(await register.closeOverdue(new Date(midnight.getTime() - 1000))).toBe(false);

    // Qualquer ação no caixa fecha o de ontem antes: na hora da meia-noite, com o dinheiro esperado e sem contagem
    expect((await register.current(owner)).session).toBeNull();
    const closed = await prisma.storeCashSession.findUniqueOrThrow({ where: { id: session.id } });
    expect(closed).toMatchObject({ openKey: null, closedById: null, countedCents: null, expectedCents: 2000, closeNote: AUTO_CLOSE_NOTE });
    expect(closed.closedAt!.getTime()).toBe(midnight.getTime());
    expect((await register.history()).find((h) => h.id === session.id)).toMatchObject({ closedBy: null, countedCents: null, differenceCents: null });
    expect((await register.session(session.id)).summary).toMatchObject({ expectedCents: 2000, differenceCents: null });

    // Venda depois da meia-noite não cai no caixa de ontem
    await expect(register.sell(sale([[ids.ice, 1]], 1000), owner)).rejects.toThrow('O caixa está fechado');
    expect(await register.closeOverdue()).toBe(false);

    // Quem estava contando confirma 5 minutos depois da meia-noite: a contagem vale para o caixa que fechou sozinho
    await prisma.storeCashSession.update({ where: { id: session.id }, data: { closedAt: new Date(Date.now() - 5 * 60_000) } });
    const counted = await register.close({ countedCents: 1900, note: null }, employee);
    expect(counted.session.id).toBe(session.id);
    expect((await register.session(session.id)).summary).toMatchObject({ expectedCents: 2000, differenceCents: -100 });
    // Contado uma vez, não pega a próxima contagem
    await expect(register.close({ countedCents: 0, note: null }, owner)).rejects.toThrow('O caixa está fechado');

    // O caixa de hoje abre normalmente
    await openWith(500);
    expect((await current()).openingCents).toBe(500);
  });
});
