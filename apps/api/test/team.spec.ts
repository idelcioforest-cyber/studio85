import { BadRequestException, ConflictException, ExecutionContext, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import * as crypto from 'crypto';
import { PrismaService } from '../src/prisma/prisma.service';
import { RolesGuard } from '../src/common/guards/roles.guard';
import { StoreAdminController } from '../src/modules/store/store-admin.controller';
import { AppointmentsController } from '../src/modules/appointments/appointments.controller';
import { AppointmentsService } from '../src/modules/appointments/appointments.service';
import { RevenueController } from '../src/modules/revenue/revenue.controller';
import { ServicesController } from '../src/modules/services/services.controller';
import { TeamController } from '../src/modules/team/team.controller';
import { TeamService } from '../src/modules/team/team.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { ScheduleService } from '../src/modules/schedule/schedule.service';
import { MailService } from '../src/modules/mail/mail.service';
import { verifyPassword } from '../src/common/utils/crypto.util';

/**
 * Acesso de funcionário: opera o dia a dia (pátio, caixa, pedidos, vitrine e estoque)
 * sem mudar preço, dar desconto, desfazer recebimento nem ver o faturamento.
 */
describe('Equipe: acesso de funcionário', () => {
  const prisma = new PrismaService();
  const team = new TeamService(prisma);
  const auth = new AuthService(prisma, {} as JwtService, {} as MailService);
  const appointments = new AppointmentsService(prisma, new ScheduleService(prisma), {} as never, {} as never);
  const tag = crypto.randomBytes(3).toString('hex');
  const email = `func.${tag}@demo.studio85.test`;
  const createdUsers: string[] = [];
  const createdAppointments: string[] = [];

  // Lê os @Roles reais de cada rota, como o guard faz em produção
  const guard = new RolesGuard(new Reflector());
  const can = (roles: string[], controller: { prototype: object; name: string }, method: string) => {
    const handler = (controller.prototype as Record<string, unknown>)[method];
    if (typeof handler !== 'function') throw new Error(`${controller.name}.${method} não existe`);
    const context = {
      getHandler: () => handler,
      getClass: () => controller,
      switchToHttp: () => ({ getRequest: () => ({ user: { id: 'u', roles } }) }),
    } as unknown as ExecutionContext;
    try {
      return guard.canActivate(context);
    } catch (err) {
      if (err instanceof ForbiddenException) return false;
      throw err;
    }
  };

  afterAll(async () => {
    for (const id of createdAppointments) {
      const orders = await prisma.order.findMany({ where: { appointmentId: id }, select: { id: true } });
      await prisma.payment.deleteMany({ where: { orderId: { in: orders.map((o) => o.id) } } });
      await prisma.order.deleteMany({ where: { appointmentId: id } });
      await prisma.appointment.delete({ where: { id } }).catch(() => undefined);
    }
    await prisma.user.deleteMany({ where: { id: { in: createdUsers } } });
    await prisma.$disconnect();
  });

  it('funcionário opera, mas não vê vendas nem mexe em preço', () => {
    const employee = ['ATTENDANT'];
    const allowed: [{ prototype: object; name: string }, string][] = [
      [StoreAdminController, 'board'],
      [StoreAdminController, 'accept'],
      [StoreAdminController, 'dispatch'],
      [StoreAdminController, 'deliver'],
      [StoreAdminController, 'cancel'],
      [StoreAdminController, 'products'],
      [StoreAdminController, 'setActive'],
      [StoreAdminController, 'categories'],
      [StoreAdminController, 'stock'],
      [StoreAdminController, 'move'],
      [StoreAdminController, 'pause'],
      [StoreAdminController, 'resume'],
      [AppointmentsController, 'adminPay'],
      [AppointmentsController, 'adminCash'],
      [AppointmentsController, 'adminWalkIn'],
    ];
    const blocked: [{ prototype: object; name: string }, string][] = [
      [StoreAdminController, 'summary'],
      [StoreAdminController, 'createProduct'],
      [StoreAdminController, 'updateProduct'],
      [StoreAdminController, 'deleteProduct'],
      [StoreAdminController, 'barcode'],
      [StoreAdminController, 'imageFromBarcode'],
      [StoreAdminController, 'createCategory'],
      [StoreAdminController, 'deliveryPricing'],
      [StoreAdminController, 'updateDeliveryPricing'],
      [StoreAdminController, 'deliveryFee'],
      [StoreAdminController, 'couriers'],
      [StoreAdminController, 'couponList'],
      [StoreAdminController, 'settings'],
      [StoreAdminController, 'updateSettings'],
      [AppointmentsController, 'adminUnpay'],
      [RevenueController, 'report'],
      [ServicesController, 'adminFindAll'],
      [TeamController, 'list'],
      [TeamController, 'create'],
    ];
    for (const [c, m] of allowed) expect([c.name, m, can(employee, c, m)]).toEqual([c.name, m, true]);
    for (const [c, m] of blocked) expect([c.name, m, can(employee, c, m)]).toEqual([c.name, m, false]);
    // O dono continua com tudo
    for (const [c, m] of [...allowed, ...blocked]) expect(can(['ADMIN'], c, m)).toBe(true);
    // Cliente não entra em nada do painel
    expect(can(['CLIENT'], StoreAdminController, 'board')).toBe(false);
  });

  it('dono cadastra funcionário com senha provisória; e-mail repetido ou de cliente é recusado', async () => {
    const res = await team.create({ name: 'FUNCIONARIO TESTE', email, phone: '51999990000' });
    createdUsers.push(res.member.id);
    expect(res.member).toMatchObject({ role: 'ATTENDANT', roleLabel: 'Funcionário', isOwner: false, active: true, pendingFirstAccess: true });
    expect(res.temporaryPassword).toMatch(/^[A-Za-z2-9]{10}$/);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: res.member.id } });
    expect(user.status).toBe('ACTIVE');
    expect(user.profileIncomplete).toBe(false);
    expect(await verifyPassword(user.passwordHash, res.temporaryPassword)).toBe(true);

    await expect(team.create({ name: 'OUTRO', email })).rejects.toThrow(ConflictException);

    const client = await prisma.user.create({
      data: { name: 'CLIENTE TESTE', email: `cli.${tag}@demo.studio85.test`, passwordHash: 'x', status: 'ACTIVE' },
    });
    createdUsers.push(client.id);
    await expect(team.create({ name: 'CLIENTE TESTE', email: client.email! })).rejects.toThrow(/conta de cliente/);
  });

  it('primeiro acesso: funcionário só cria a senha (diferente da provisória) e uma vez', async () => {
    const id = createdUsers[0];
    await expect(auth.setFirstPassword(id, { newPassword: 'Forte@2026ok' })).resolves.toMatchObject({ success: true });
    const user = await prisma.user.findUniqueOrThrow({ where: { id } });
    expect(user.mustChangePassword).toBe(false);
    await expect(auth.setFirstPassword(id, { newPassword: 'Outra@2026ok' })).rejects.toThrow(BadRequestException);

    // Cliente cadastrado no balcão (cadastro incompleto) continua no fluxo completo (CPF), não neste atalho
    const client = createdUsers[1];
    await prisma.user.update({ where: { id: client }, data: { mustChangePassword: true, profileIncomplete: true } });
    await expect(auth.setFirstPassword(client, { newPassword: 'Forte@2026ok' })).rejects.toThrow(BadRequestException);
  });

  it('desativar, nova senha e editar valem só para funcionário', async () => {
    const id = createdUsers[0];
    await team.setStatus(id, false);
    expect((await prisma.user.findUniqueOrThrow({ where: { id } })).status).toBe('INACTIVE');
    await expect(team.resetPassword(id)).rejects.toThrow(/Reative/);
    await team.setStatus(id, true);
    const reset = await team.resetPassword(id);
    const user = await prisma.user.findUniqueOrThrow({ where: { id } });
    expect(user.mustChangePassword).toBe(true);
    expect(await verifyPassword(user.passwordHash, reset.temporaryPassword)).toBe(true);

    const edited = await team.update(id, { name: 'FUNCIONARIO EDITADO', phone: null });
    expect(edited.member).toMatchObject({ name: 'FUNCIONARIO EDITADO', phone: null });

    const owner = await prisma.user.findFirst({ where: { roles: { some: { role: { name: 'ADMIN' } } } }, select: { id: true } });
    // O dono nunca é desativado por esta tela
    if (owner) await expect(team.setStatus(owner.id, false)).rejects.toThrow(/não encontrado|dono/);
    await expect(team.setStatus(createdUsers[1], false)).rejects.toThrow(NotFoundException);
  });

  it('caixa do funcionário: sem desconto e sem totais, sempre o dia de hoje', async () => {
    const now = new Date();
    const a = await prisma.appointment.create({
      data: {
        readableCode: `T-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        customerName: 'TESTE CAIXA FUNCIONARIO',
        vehicleLabel: 'CARRO DE TESTE',
        vehicleSize: 'MEDIUM',
        status: 'READY',
        startsAt: now,
        endsAt: new Date(now.getTime() + 3600_000),
        totalPriceCents: 8000,
        priceSnapshotJson: '{}',
      },
    });
    createdAppointments.push(a.id);

    await expect(appointments.adminPay(a.id, { method: 'CASH', amountCents: 7000 }, false)).rejects.toThrow(ForbiddenException);
    await expect(appointments.adminPay(a.id, { method: 'CASH', amountCents: 9000 }, false)).rejects.toThrow(ForbiddenException);
    await expect(appointments.adminPay(a.id, { method: 'CASH', amountCents: 8000 }, false)).resolves.toMatchObject({ success: true });

    const employeeCash = await appointments.adminCash('2026-01-01', false);
    expect(employeeCash.totals).toBeNull();
    expect(employeeCash.date).not.toBe('2026-01-01');
    expect(employeeCash.received.some((r) => r.id === a.id)).toBe(true);
    const ownerCash = await appointments.adminCash(undefined, true);
    expect(ownerCash.totals?.byMethod.CASH).toBeGreaterThanOrEqual(8000);
  });

  it('atividade em português, com placa e produto', async () => {
    const id = createdUsers[0];
    const appointmentId = createdAppointments[0];
    await prisma.appointment.update({ where: { id: appointmentId }, data: { vehiclePlate: 'TST1E23' } });
    await prisma.auditLog.createMany({
      data: [
        { userId: id, action: `POST /api/v1/admin/appointments/${appointmentId}/pay`, resource: 'admin', resourceId: appointmentId, diffBeforeJson: JSON.stringify({ method: 'PIX' }) },
        { userId: id, action: 'POST /api/v1/admin/store/pause', resource: 'admin', diffBeforeJson: JSON.stringify({ minutes: 15 }) },
        { userId: id, action: 'POST /api/v1/admin/qualquer-coisa', resource: 'admin' },
      ],
    });
    const activity = await team.activity(id, ['ADMIN']);
    const texts = activity.map((a) => a.text);
    expect(texts).toContain('Recebeu o pagamento de TST1E23 no Pix');
    expect(texts).toContain('Pausou a loja');
    expect(texts.some((t) => t.includes('qualquer-coisa'))).toBe(false);
    await prisma.auditLog.deleteMany({ where: { userId: id } });
  });

  it('a conta da plataforma não aparece na equipe para o dono', async () => {
    const roleId = async (name: string) => (await prisma.role.upsert({ where: { name }, update: {}, create: { name } })).id;
    const platform = await prisma.user.create({
      data: {
        name: 'PLATAFORMA TESTE',
        email: `plat.${tag}@demo.studio85.test`,
        passwordHash: 'x',
        status: 'ACTIVE',
        roles: { create: [{ roleId: await roleId('SUPER_ADMIN') }, { roleId: await roleId('ADMIN') }] },
      },
    });
    createdUsers.push(platform.id);

    for (const viewer of [['ADMIN'], ['MANAGER']]) {
      const seen = (await team.list(viewer)).map((m) => m.id);
      expect(seen).not.toContain(platform.id);
      expect(seen).toContain(createdUsers[0]);
      await expect(team.activity(platform.id, viewer)).rejects.toThrow(NotFoundException);
    }
    // Quem é da plataforma continua vendo todos
    expect((await team.list(['SUPER_ADMIN', 'ADMIN'])).map((m) => m.id)).toContain(platform.id);
    await expect(team.activity(platform.id, ['SUPER_ADMIN', 'ADMIN'])).resolves.toEqual([]);
    // Nem tentando cadastrar o mesmo e-mail a tela conta de quem ele é
    await expect(team.create({ name: 'OUTRO', email: platform.email! })).rejects.toThrow(/não pode ser usado/);
  });
});
