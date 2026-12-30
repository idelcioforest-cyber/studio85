import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '@autowash/shared';
import { PrismaService } from '../src/prisma/prisma.service';
import { RolesGuard } from '../src/common/guards/roles.guard';
import { JwtStrategy } from '../src/modules/auth/jwt.strategy';
import { PlatformService } from '../src/modules/platform/platform.service';
import { StoreDashboardService } from '../src/modules/store/store-dashboard.service';
import { StoreCatalogService } from '../src/modules/store/store-catalog.service';
import { toZonedDateString } from '../src/common/utils/timezone.util';

/**
 * Área do dono da plataforma: só o SUPER_ADMIN entra (nem o administrador do lava-jato),
 * o acesso diário dos clientes é registrado e o funil conta cada aba uma vez por etapa por dia.
 */
describe('Super admin: acesso e indicadores', () => {
  const prisma = new PrismaService();
  const platform = new PlatformService(prisma);
  const tag = Date.now();
  const ids = { client: '', pending: '', staff: '' };
  const sessions = [`s${tag}a000000000`, `s${tag}b000000000`, `s${tag}c000000000`];
  const extra: string[] = [];
  const browser = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) AppleWebKit/605.1.15 Mobile/15E148';

  const contextFor = (roles: string[]) =>
    ({
      getHandler: () => undefined,
      getClass: () => undefined,
      switchToHttp: () => ({ getRequest: () => ({ user: { id: 'u', roles } }) }),
    }) as unknown as ExecutionContext;
  const guardFor = (required: UserRole[]) => new RolesGuard({ getAllAndOverride: () => required } as unknown as Reflector);

  beforeAll(async () => {
    const roles = Object.fromEntries((await prisma.role.findMany()).map((r) => [r.name, r.id]));
    const mk = (name: string, status: 'ACTIVE' | 'PENDING_VERIFICATION', roleNames: string[]) =>
      prisma.user.create({
        data: {
          name,
          email: `${name.toLowerCase().replace(/\s/g, '.')}.${tag}@studio85.test`,
          passwordHash: 'x',
          status,
          roles: { create: roleNames.map((r) => ({ roleId: roles[r] })) },
        },
      });
    ids.client = (await mk('CLIENTE PLATAFORMA', 'ACTIVE', ['CLIENT'])).id;
    ids.pending = (await mk('CLIENTE PELA METADE', 'PENDING_VERIFICATION', ['CLIENT'])).id;
    ids.staff = (await mk('EQUIPE PLATAFORMA', 'ACTIVE', ['CLIENT', 'ADMIN'])).id;
  });

  afterAll(async () => {
    await prisma.siteEvent.deleteMany({ where: { sessionId: { in: sessions } } });
    await prisma.userActivityDay.deleteMany({ where: { userId: { in: extra } } });
    await prisma.user.deleteMany({ where: { id: { in: [...Object.values(ids), ...extra] } } });
    await prisma.$disconnect();
  });

  it('1. Só o SUPER_ADMIN entra; o administrador do lava-jato continua com o painel dele', () => {
    expect(() => guardFor([UserRole.SUPER_ADMIN]).canActivate(contextFor(['ADMIN']))).toThrow(ForbiddenException);
    expect(guardFor([UserRole.SUPER_ADMIN]).canActivate(contextFor(['ADMIN', 'SUPER_ADMIN']))).toBe(true);
    expect(guardFor([UserRole.ADMIN, UserRole.MANAGER]).canActivate(contextFor(['ADMIN']))).toBe(true);
  });

  it('2. Cliente logado fica registrado uma vez por dia; equipe não entra nos números', async () => {
    const today = toZonedDateString(new Date(), 'America/Sao_Paulo');
    const before = await platform.overview(7);
    const strategy = new JwtStrategy(prisma);
    await strategy.validate({ sub: ids.client, email: '', roles: [] });
    await strategy.validate({ sub: ids.client, email: '', roles: [] });
    await strategy.validate({ sub: ids.staff, email: '', roles: [] });
    // A gravação não segura a requisição: espera ela terminar
    await new Promise((r) => setTimeout(r, 300));
    expect(await prisma.userActivityDay.count({ where: { userId: ids.client, day: today } })).toBe(1);

    const after = await platform.overview(7);
    expect(after.users.activeToday - before.users.activeToday).toBeGreaterThanOrEqual(1);
    expect(after.unfinishedSignups.map((u) => u.name)).toContain('CLIENTE PELA METADE');
    expect(after.unfinishedSignups.find((u) => u.name === 'CLIENTE PELA METADE')?.reason).toBe('Não confirmou o e-mail');
    expect(after.unfinishedSignups.map((u) => u.name)).not.toContain('EQUIPE PLATAFORMA');
  });

  it('3. Funil: cada aba conta uma vez por etapa no dia; robô não conta', async () => {
    const before = (await platform.overview(7)).funnel;
    for (const type of ['visit', 'booking_open', 'booking_slot', 'booking_done'] as const) {
      await platform.recordEvent({ type, sessionId: sessions[0] }, browser);
    }
    await platform.recordEvent({ type: 'visit', sessionId: sessions[0] }, browser); // repetida
    await platform.recordEvent({ type: 'visit', sessionId: sessions[1] }, browser);
    await platform.recordEvent({ type: 'booking_open', sessionId: sessions[1] }, browser);
    await platform.recordEvent({ type: 'visit', sessionId: `bot${tag}0000000000` }, 'Googlebot/2.1 (+http://www.google.com/bot.html)');

    const after = (await platform.overview(7)).funnel;
    expect(after.visits - before.visits).toBe(2);
    expect(after.bookingOpen - before.bookingOpen).toBe(2);
    expect(after.bookingSlot - before.bookingSlot).toBe(1);
    expect(after.bookingDone - before.bookingDone).toBe(1);
    // Abriu o agendamento e não confirmou: a segunda aba
    expect(after.abandoned - before.abandoned).toBe(1);
  });

  it('4. Comissão: no modo temporário o Pix cai inteiro na conta da plataforma, mas só os 5% da lavagem contam (a conveniência não tem)', async () => {
    const before = (await platform.overview(1)).online;
    const tag = Date.now().toString(36).slice(-6).toUpperCase();
    const store = await prisma.storeOrder.create({
      data: {
        code: `TST-${tag}`,
        fulfillment: 'PICKUP',
        paymentMethod: 'PIX_ONLINE',
        customerName: 'Teste comissão',
        subtotalCents: 300,
        totalCents: 300,
        deliveryCode: '0000',
        etaMinMinutes: 10,
        etaMaxMinutes: 20,
      },
    });
    const wash = await prisma.order.create({ data: { subtotalCents: 300, totalCents: 300, status: 'PAID' } });
    const shop = await prisma.order.create({ data: { storeOrderId: store.id, subtotalCents: 300, totalCents: 300, status: 'PAID' } });
    try {
      for (const order of [wash, shop]) {
        await prisma.payment.create({
          data: { orderId: order.id, provider: 'PAGARME', method: 'PIX', amountCents: 300, status: 'PAID', paidAt: new Date(), platformFeePercent: 100, platformFeeCents: 300, recipientCents: 0 },
        });
      }
      const after = (await platform.overview(1)).online;
      expect(after.count - before.count).toBe(2);
      expect(after.netCents - before.netCents).toBe(600);
      // 5% dos R$ 3,00 da lavagem; nada dos R$ 3,00 da conveniência
      expect(after.platformFeeCents - before.platformFeeCents).toBe(15);
    } finally {
      await prisma.payment.deleteMany({ where: { orderId: { in: [wash.id, shop.id] } } });
      await prisma.order.deleteMany({ where: { id: { in: [wash.id, shop.id] } } });
      await prisma.storeOrder.delete({ where: { id: store.id } });
    }
  });

  it('5. O que chama atenção: conveniência x estética automotiva por etapa, e as vendas da conveniência sem cancelados', async () => {
    const before = await platform.overview(1);
    // Aba 1 viu a loja, pôs na sacola e pediu; aba 2 viu a loja e a estética automotiva
    for (const type of ['store_view', 'store_add', 'store_order'] as const) await platform.recordEvent({ type, sessionId: sessions[0] }, browser);
    await platform.recordEvent({ type: 'store_view', sessionId: sessions[0] }, browser); // repetida
    await platform.recordEvent({ type: 'store_view', sessionId: sessions[1] }, browser);
    await platform.recordEvent({ type: 'wash_view', sessionId: sessions[1] }, browser);

    const code = Date.now().toString(36).slice(-6).toUpperCase();
    const order = (suffix: string, data: Record<string, unknown>) =>
      prisma.storeOrder.create({
        data: { code: `TS${suffix}-${code}`, paymentMethod: 'CASH', customerName: 'Teste atenção', subtotalCents: 0, totalCents: 0, deliveryCode: '0000', etaMinMinutes: 10, etaMaxMinutes: 20, ...data } as never,
      });
    const created = [
      await order('A', { fulfillment: 'DELIVERY', status: 'DELIVERED', userId: ids.client, subtotalCents: 2000, totalCents: 2000 }),
      await order('B', { fulfillment: 'COUNTER', status: 'DELIVERED', subtotalCents: 500, totalCents: 500 }),
      await order('C', { fulfillment: 'PICKUP', status: 'CANCELLED', userId: ids.client, subtotalCents: 900, totalCents: 900 }),
      await order('D', { fulfillment: 'PICKUP', status: 'AWAITING_PAYMENT', userId: ids.client, subtotalCents: 700, totalCents: 700 }),
    ];
    const product = `Produto atencao ${code}`;
    await prisma.storeOrderItem.create({ data: { orderId: created[0].id, name: product, unitPriceCents: 40, quantity: 500, totalCents: 2000 } });
    await prisma.storeOrderItem.create({ data: { orderId: created[2].id, name: product, unitPriceCents: 1, quantity: 900, totalCents: 900 } });
    const unpaid = `Produto sem pagar ${code}`;
    await prisma.storeOrderItem.create({ data: { orderId: created[3].id, name: unpaid, unitPriceCents: 1, quantity: 700, totalCents: 700 } });
    try {
      const after = await platform.overview(1);
      expect(after.attention.store.views - before.attention.store.views).toBe(2);
      expect(after.attention.store.interested - before.attention.store.interested).toBe(1);
      expect(after.attention.store.done - before.attention.store.done).toBe(1);
      expect(after.attention.wash.views - before.attention.wash.views).toBe(1);
      expect(after.series.at(-1)!.storeViews - before.series.at(-1)!.storeViews).toBe(2);

      // Os outros testes da loja rodam ao mesmo tempo no mesmo banco: os totais gerais sobem pelo menos isto
      expect(after.store.appOrders - before.store.appOrders).toBeGreaterThanOrEqual(1);
      expect(after.store.counterSales - before.store.counterSales).toBeGreaterThanOrEqual(1);
      expect(after.store.cancelled - before.store.cancelled).toBeGreaterThanOrEqual(1);
      expect(after.store.revenueCents - before.store.revenueCents).toBeGreaterThanOrEqual(2500);
      expect(after.store.deliveries - before.store.deliveries).toBeGreaterThanOrEqual(1);
      expect(after.store.buyers - before.store.buyers).toBeGreaterThanOrEqual(1);
      expect(after.series.at(-1)!.storeSales - before.series.at(-1)!.storeSales).toBeGreaterThanOrEqual(2);
      // Mais vendidos (nomes só deste teste): as 900 unidades do cancelado e as 700 do Pix sem confirmar não contam
      expect(after.topProducts.find((p) => p.name === product)?.quantity).toBe(500);
      expect(after.topProducts.some((p) => p.name === unpaid)).toBe(false);
    } finally {
      await prisma.storeOrder.deleteMany({ where: { id: { in: created.map((o) => o.id) } } });
    }
  });

  it('6. O dono vê as visitas no painel de vendas, no período escolhido, sem dados da plataforma', async () => {
    const dashboard = new StoreDashboardService(prisma, new StoreCatalogService(prisma));
    const before = (await dashboard.summary({ period: 'today' })).visits;
    for (const type of ['visit', 'store_view', 'store_add', 'wash_view', 'booking_open'] as const) {
      await platform.recordEvent({ type, sessionId: sessions[2] }, browser);
    }
    await platform.recordEvent({ type: 'store_view', sessionId: sessions[2] }, browser); // a mesma pessoa no mesmo dia conta uma vez
    const after = (await dashboard.summary({ period: 'today' })).visits;

    expect(after.current.visits - before.current.visits).toBe(1);
    expect(after.current.storeViews - before.current.storeViews).toBe(1);
    expect(after.current.storeAdds - before.current.storeAdds).toBe(1);
    expect(after.current.storeOrders - before.current.storeOrders).toBe(0);
    expect(after.current.washViews - before.current.washViews).toBe(1);
    expect(after.current.bookingOpen - before.current.bookingOpen).toBe(1);
    expect(after.current.bookingDone - before.current.bookingDone).toBe(0);
    // O período anterior (ontem) não muda com as visitas de hoje
    expect(after.previous).toEqual(before.previous);
    // Só contagens de visita: nada de comissão, cadastros ou e-mails
    expect(Object.keys(after.current).sort()).toEqual(['bookingDone', 'bookingOpen', 'storeAdds', 'storeOrders', 'storeViews', 'visits', 'washViews']);
  });

  it('7. Cadastros no painel do dono: conta só clientes, no período, e quem parou no meio', async () => {
    const dashboard = new StoreDashboardService(prisma, new StoreCatalogService(prisma));
    const roles = Object.fromEntries((await prisma.role.findMany()).map((r) => [r.name, r.id]));
    // Um dia antigo que só este teste usa: dá para conferir o número exato mesmo com outros testes rodando juntos
    const day = '2001-03-04';
    const at = new Date('2001-03-04T15:00:00Z');
    const mk = (suffix: string, roleNames: string[], status: 'ACTIVE' | 'PENDING_VERIFICATION' = 'ACTIVE') =>
      prisma.user.create({
        data: {
          name: `PESSOA ${suffix} ${tag}`,
          email: `pessoa.${suffix}.${tag}@studio85.test`,
          passwordHash: 'x',
          status,
          createdAt: at,
          roles: { create: roleNames.map((r) => ({ roleId: roles[r] })) },
        },
      });
    const client = await mk('cliente', ['CLIENT']);
    const staff = await mk('equipe', ['CLIENT', 'ATTENDANT']);
    const half = await mk('metade', ['CLIENT'], 'PENDING_VERIFICATION');
    extra.push(client.id, staff.id, half.id);
    await prisma.userActivityDay.createMany({ data: [client, staff].map((u) => ({ userId: u.id, day })) });

    const before = (await dashboard.summary({ period: 'today' })).people;
    const range = { from: day, to: day, start: new Date('2001-03-04T03:00:00Z'), end: new Date('2001-03-05T03:00:00Z'), days: 1 };
    const people = await (dashboard as unknown as { people: (r: typeof range) => Promise<{ signups: number; active: number }> }).people(range);
    expect(people).toEqual({ signups: 2, active: 1 }); // cliente e cadastro pela metade; a equipe fica de fora

    // "Até hoje": o cadastro pela metade entra na conta (outros testes podem somar, nunca diminuir)
    const now = await prisma.user.count({ where: { id: half.id, status: 'PENDING_VERIFICATION' } });
    expect(now).toBe(1);
    expect(before.pendingVerification).toBeGreaterThanOrEqual(1);
    expect(before.clients).toBeGreaterThanOrEqual(2);
    expect(Object.keys(before).sort()).toEqual(['clients', 'current', 'incompleteProfile', 'pendingVerification', 'previous']);
  });
});
