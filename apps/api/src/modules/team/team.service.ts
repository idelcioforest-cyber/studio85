import { ConflictException, Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { canManage, CreateStaffInput, formatPlate, STAFF_ROLE_LABELS, UpdateStaffInput } from '@autowash/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { generateTemporaryPassword, hashPassword } from '../../common/utils/crypto.util';
import { toZonedDateString, zonedTimeToUtc } from '../../common/utils/timezone.util';

const TIMEZONE = 'America/Sao_Paulo';
const TEAM_ROLES = ['ADMIN', 'MANAGER', 'ATTENDANT'];
const EMPLOYEE_ROLE = 'ATTENDANT';
const PLATFORM_ROLE = 'SUPER_ADMIN';

/** A conta da plataforma (suporte do sistema) não é da equipe da loja: só ela mesma se vê na lista */
const teamVisibleTo = (viewerRoles: string[]): Prisma.UserWhereInput => ({
  roles: { some: { role: { name: { in: TEAM_ROLES } } } },
  ...(viewerRoles.includes(PLATFORM_ROLE) ? {} : { NOT: { roles: { some: { role: { name: PLATFORM_ROLE } } } } }),
});

const APPOINTMENT_STATUS: Record<string, string> = {
  CONFIRMED: 'Agendado',
  CHECK_IN: 'Carro recebido',
  IN_PROGRESS: 'Em lavagem',
  READY: 'Pronto para retirada',
  DELIVERED: 'Entregue',
  CANCELLED: 'Cancelado',
  NO_SHOW: 'Não compareceu',
};
const PAYMENT_METHOD: Record<string, string> = {
  PIX: 'Pix',
  CREDIT_CARD: 'cartão de crédito',
  DEBIT_CARD: 'cartão de débito',
  CASH: 'dinheiro',
};
const money = (cents: unknown) => `R$ ${((Number(cents) || 0) / 100).toFixed(2).replace('.', ',')}`;
const STOCK_TYPE: Record<string, string> = { PURCHASE: 'entrada', LOSS: 'perda', ADJUSTMENT: 'contagem' };

type UserWithRoles = { id: string; name: string; email: string | null; phone: string | null; status: string; mustChangePassword: boolean; createdAt: Date; roles: { role: { name: string } }[] };

interface ActivityContext {
  body: Record<string, unknown>;
  car: string;
  order: string;
  product: string;
}

/** Ações do painel em português simples (a trilha de auditoria guarda método + endereço) */
const ACTIVITY_RULES: { re: RegExp; kind: 'car' | 'order' | 'product' | 'none'; text: (c: ActivityContext) => string }[] = [
  { re: /^PATCH \/admin\/appointments\/[^/]+\/status/, kind: 'car', text: (c) => `Mudou ${c.car} para "${APPOINTMENT_STATUS[String(c.body.status)] ?? String(c.body.status ?? '')}"` },
  { re: /^PATCH \/admin\/appointments\/[^/]+\/fin/, kind: 'car', text: (c) => `Liberou o horário de ${c.car} (nova previsão ${String(c.body.finishTime ?? '')})` },
  { re: /^POST \/admin\/appointments\/walk-in/, kind: 'none', text: () => 'Cadastrou um carro que chegou sem agendar' },
  { re: /^POST \/admin\/appointments$/, kind: 'none', text: () => 'Agendou um horário para um cliente' },
  {
    re: /^POST \/admin\/appointments\/[^/]+\/pay/,
    kind: 'car',
    text: (c) => `Recebeu o pagamento de ${c.car}${PAYMENT_METHOD[String(c.body.method)] ? ` no ${PAYMENT_METHOD[String(c.body.method)]}` : ''}`,
  },
  { re: /^DELETE \/admin\/appointments\/[^/]+\/pay/, kind: 'car', text: (c) => `Desfez o recebimento de ${c.car}` },
  { re: /^POST \/admin\/appointments\/[^/]+\/receipt/, kind: 'car', text: (c) => `Anexou o comprovante de ${c.car}` },
  { re: /^DELETE \/admin\/appointments\/[^/]+\/receipt/, kind: 'car', text: (c) => `Removeu o comprovante de ${c.car}` },
  { re: /^POST \/admin\/appointments\/[^/]+\/photos/, kind: 'car', text: (c) => `Enviou foto de ${c.car}` },
  { re: /^DELETE \/admin\/photos\//, kind: 'none', text: () => 'Apagou uma foto' },
  { re: /^POST \/admin\/appointments\/[^/]+\/notify/, kind: 'car', text: (c) => `Mandou aviso no WhatsApp sobre ${c.car}` },
  { re: /^POST \/admin\/customers\/[^/]+\/access/, kind: 'none', text: () => 'Liberou o app para um cliente' },
  { re: /^PUT \/admin\/customers\/[^/]+/, kind: 'none', text: () => 'Corrigiu os dados de um cliente' },
  { re: /^DELETE \/admin\/customers\/[^/]+/, kind: 'none', text: () => 'Excluiu um cliente' },
  { re: /^POST \/admin\/customers\/[^/]+\/password/, kind: 'none', text: () => 'Gerou uma senha provisória para um cliente' },
  { re: /^POST \/admin\/store\/orders\/[^/]+\/accept/, kind: 'order', text: (c) => `Aceitou o pedido ${c.order}` },
  { re: /^POST \/admin\/store\/orders\/[^/]+\/ready/, kind: 'order', text: (c) => `Separou o pedido ${c.order}` },
  { re: /^POST \/admin\/store\/orders\/[^/]+\/dispatch/, kind: 'order', text: (c) => `Despachou o pedido ${c.order}` },
  { re: /^POST \/admin\/store\/orders\/[^/]+\/arrived/, kind: 'order', text: (c) => `Avisou a chegada do pedido ${c.order}` },
  { re: /^POST \/admin\/store\/orders\/[^/]+\/deliver/, kind: 'order', text: (c) => `Entregou o pedido ${c.order}` },
  { re: /^POST \/admin\/store\/orders\/[^/]+\/cancel/, kind: 'order', text: (c) => `Cancelou o pedido ${c.order}${c.body.reason ? ` (${String(c.body.reason)})` : ''}` },
  {
    re: /^PATCH \/admin\/store\/products\/[^/]+\/active/,
    kind: 'product',
    text: (c) => (c.body.isActive ? `Voltou ${c.product} para a vitrine` : `Tirou ${c.product} da vitrine`),
  },
  { re: /^POST \/admin\/store\/stock/, kind: 'product', text: (c) => `Lançou ${STOCK_TYPE[String(c.body.type)] ?? 'movimento'} de ${String(c.body.quantity ?? '')} em ${c.product}` },
  { re: /^POST \/admin\/store\/register\/open/, kind: 'none', text: (c) => `Abriu o caixa da conveniência com ${money(c.body.openingCents)} de troco` },
  {
    re: /^POST \/admin\/store\/register\/movements/,
    kind: 'none',
    text: (c) => `${c.body.type === 'SUPPLY' ? 'Colocou' : 'Retirou'} ${money(c.body.amountCents)} ${c.body.type === 'SUPPLY' ? 'no' : 'do'} caixa da conveniência${c.body.reason ? ` (${String(c.body.reason)})` : ''}`,
  },
  { re: /^POST \/admin\/store\/register\/close/, kind: 'none', text: (c) => `Fechou o caixa da conveniência contando ${money(c.body.countedCents)}` },
  // A trilha guarda só o começo do endereço: o "/cancel" do fim chega cortado
  { re: /^POST \/admin\/store\/register\/sales\/[^/]+\/c/, kind: 'order', text: (c) => `Cancelou a venda ${c.order} do balcão${c.body.reason ? ` (${String(c.body.reason)})` : ''}` },
  { re: /^POST \/admin\/store\/register\/sales$/, kind: 'none', text: (c) => `Vendeu ${money(c.body.expectedTotalCents)} no balcão` },
  { re: /^POST \/admin\/store\/pause/, kind: 'none', text: () => 'Pausou a loja' },
  { re: /^POST \/admin\/store\/resume/, kind: 'none', text: () => 'Reabriu a loja' },
  { re: /^(PUT|POST) \/admin\/store\/products/, kind: 'product', text: (c) => `Editou o produto ${c.product}` },
  { re: /^(PUT|POST|PATCH|DELETE) \/admin\/(services|service-categories)/, kind: 'none', text: () => 'Mudou serviços ou preços da estética' },
  { re: /^(PUT|POST|DELETE) \/admin\/store\/(zones|couriers)/, kind: 'none', text: () => 'Mudou entregas da conveniência' },
  { re: /^(PUT|POST|DELETE) \/admin\/store\/coupons/, kind: 'none', text: () => 'Mudou cupons da conveniência' },
  { re: /^PUT \/admin\/store\/settings/, kind: 'none', text: () => 'Mudou os ajustes da loja' },
  { re: /^(POST|PUT|PATCH) \/admin\/team/, kind: 'none', text: () => 'Mexeu na equipe' },
  { re: /^POST \/auth\/(first-password|complete-profile)/, kind: 'none', text: () => 'Criou a própria senha' },
  { re: /^POST \/auth\/change-password/, kind: 'none', text: () => 'Trocou a própria senha' },
  { re: /^POST \/auth\/logout/, kind: 'none', text: () => 'Saiu do painel' },
];

@Injectable()
export class TeamService {
  constructor(private prisma: PrismaService) {}

  /** Todos que entram no painel: dono, gerente e funcionários */
  async list(viewerRoles: string[]) {
    const users = await this.prisma.user.findMany({
      where: teamVisibleTo(viewerRoles),
      include: { roles: { include: { role: true } } },
      orderBy: { name: 'asc' },
    });
    const ids = users.map((u) => u.id);
    const todayStart = zonedTimeToUtc(toZonedDateString(new Date(), TIMEZONE), '00:00', TIMEZONE);
    const [lastActions, today] = await Promise.all([
      this.prisma.auditLog.groupBy({ by: ['userId'], where: { userId: { in: ids } }, _max: { createdAt: true } }),
      this.prisma.auditLog.groupBy({ by: ['userId'], where: { userId: { in: ids }, createdAt: { gte: todayStart } }, _count: { _all: true } }),
    ]);
    const lastBy = new Map(lastActions.map((a) => [a.userId, a._max.createdAt]));
    const todayBy = new Map(today.map((a) => [a.userId, a._count._all]));

    return users
      .map((u) => ({ ...this.view(u), lastActionAt: lastBy.get(u.id) ?? null, actionsToday: todayBy.get(u.id) ?? 0 }))
      .sort((a, b) => Number(b.isOwner) - Number(a.isOwner) || Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
  }

  /** Novo funcionário: entra com senha provisória (mostrada uma vez) e cria a própria no primeiro login */
  async create(input: CreateStaffInput) {
    const existing = await this.prisma.user.findUnique({
      where: { email: input.email },
      include: { roles: { include: { role: true } } },
    });
    if (existing) {
      const roles = existing.roles.map((r) => r.role.name);
      if (roles.includes(PLATFORM_ROLE)) throw new ConflictException('Este e-mail não pode ser usado. Use outro e-mail para o acesso de funcionário.');
      const isTeam = roles.some((r) => TEAM_ROLES.includes(r));
      throw new ConflictException(
        isTeam
          ? 'Este e-mail já está na equipe.'
          : 'Este e-mail já tem uma conta de cliente no app. Use outro e-mail para o acesso de funcionário.',
      );
    }

    const role = await this.prisma.role.upsert({
      where: { name: EMPLOYEE_ROLE },
      update: {},
      create: { name: EMPLOYEE_ROLE, description: 'Funcionário: opera pátio, caixa e pedidos, sem preços nem faturamento' },
    });
    const temporaryPassword = generateTemporaryPassword();
    const user = await this.prisma.user.create({
      data: {
        name: input.name,
        email: input.email,
        phone: input.phone ?? null,
        passwordHash: await hashPassword(temporaryPassword),
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        mustChangePassword: true,
        profileIncomplete: false,
        roles: { create: { roleId: role.id } },
      },
      include: { roles: { include: { role: true } } },
    });

    return {
      success: true,
      message: 'Funcionário cadastrado. Envie o e-mail e a senha provisória para o primeiro acesso.',
      member: { ...this.view(user), lastActionAt: null, actionsToday: 0 },
      temporaryPassword,
    };
  }

  async update(id: string, input: UpdateStaffInput) {
    await this.findEmployee(id);
    const user = await this.prisma.user.update({
      where: { id },
      data: { name: input.name, phone: input.phone ?? null },
      include: { roles: { include: { role: true } } },
    });
    return { success: true, message: 'Dados atualizados.', member: this.view(user) };
  }

  /** Esqueceu a senha ou nunca entrou: gera outra provisória */
  async resetPassword(id: string) {
    const user = await this.findEmployee(id);
    if (user.status !== 'ACTIVE') throw new BadRequestException('Reative o acesso antes de gerar uma nova senha.');
    const temporaryPassword = generateTemporaryPassword();
    await this.prisma.user.update({
      where: { id },
      data: { passwordHash: await hashPassword(temporaryPassword), mustChangePassword: true, passwordResetToken: null, passwordResetExpiresAt: null },
    });
    return {
      success: true,
      message: 'Nova senha provisória gerada. A anterior parou de funcionar.',
      email: user.email,
      temporaryPassword,
    };
  }

  /** Desativar corta o acesso na hora (a sessão aberta para de funcionar na próxima ação) */
  async setStatus(id: string, active: boolean) {
    await this.findEmployee(id);
    const user = await this.prisma.user.update({
      where: { id },
      data: { status: active ? 'ACTIVE' : 'INACTIVE' },
      include: { roles: { include: { role: true } } },
    });
    return {
      success: true,
      message: active ? 'Acesso reativado.' : 'Acesso desativado. O histórico das ações continua guardado.',
      member: this.view(user),
    };
  }

  /** O que a pessoa fez no painel, em português simples */
  async activity(id: string, viewerRoles: string[]) {
    const member = await this.prisma.user.findFirst({
      where: { id, ...teamVisibleTo(viewerRoles) },
      select: { id: true },
    });
    if (!member) throw new NotFoundException('Pessoa da equipe não encontrada.');

    const logs = await this.prisma.auditLog.findMany({
      where: { userId: id },
      orderBy: { createdAt: 'desc' },
      take: 60,
      select: { id: true, action: true, resourceId: true, diffBeforeJson: true, createdAt: true },
    });

    const parsed = logs.map((log) => {
      const action = log.action.replace(/ \/api\/v\d+/, ' ').replace(/ \/+/, ' /').replace(/\?.*$/, '');
      const rule = ACTIVITY_RULES.find((r) => r.re.test(action));
      let body: Record<string, unknown> = {};
      try {
        const value = log.diffBeforeJson ? JSON.parse(log.diffBeforeJson) : {};
        if (value && typeof value === 'object' && !Array.isArray(value)) body = value;
      } catch {
        // corpo ilegível: segue sem detalhes
      }
      return { log, rule, body };
    });

    const ids = (kind: 'car' | 'order' | 'product') =>
      [
        ...new Set(
          parsed
            .filter((p) => p.rule?.kind === kind)
            .map((p) => (kind === 'product' && typeof p.body.productId === 'string' ? p.body.productId : p.log.resourceId))
            .filter((v): v is string => Boolean(v)),
        ),
      ];
    const [cars, orders, products] = await Promise.all([
      this.prisma.appointment.findMany({ where: { id: { in: ids('car') } }, select: { id: true, readableCode: true, vehiclePlate: true, vehicleLabel: true } }),
      this.prisma.storeOrder.findMany({ where: { id: { in: ids('order') } }, select: { id: true, code: true } }),
      this.prisma.storeProduct.findMany({ where: { id: { in: ids('product') } }, select: { id: true, name: true } }),
    ]);
    const carBy = new Map(cars.map((c) => [c.id, c.vehiclePlate ? formatPlate(c.vehiclePlate) : c.vehicleLabel || c.readableCode]));
    const orderBy = new Map(orders.map((o) => [o.id, o.code]));
    const productBy = new Map(products.map((p) => [p.id, p.name]));

    return parsed
      .filter((p) => p.rule)
      .slice(0, 40)
      .map(({ log, rule, body }) => {
        const productId = typeof body.productId === 'string' ? body.productId : log.resourceId;
        return {
          id: log.id,
          at: log.createdAt,
          text: rule!.text({
            body,
            car: (log.resourceId && carBy.get(log.resourceId)) || 'um carro',
            order: (log.resourceId && orderBy.get(log.resourceId)) || '',
            product: (productId && productBy.get(productId)) || (typeof body.name === 'string' ? body.name : 'um produto'),
          }).replace(/\s+/g, ' ').trim(),
        };
      });
  }

  private async findEmployee(id: string): Promise<UserWithRoles> {
    const user = await this.prisma.user.findUnique({ where: { id }, include: { roles: { include: { role: true } } } });
    const roles = user?.roles.map((r) => r.role.name) ?? [];
    if (!user || !roles.includes(EMPLOYEE_ROLE)) throw new NotFoundException('Funcionário não encontrado.');
    // Dono e gerente não são alterados por aqui
    if (canManage(roles)) throw new BadRequestException('O acesso do dono não é alterado por esta tela.');
    return user;
  }

  private view(u: UserWithRoles) {
    const roles = u.roles.map((r) => r.role.name).filter((r) => TEAM_ROLES.includes(r));
    const isOwner = canManage(roles);
    const role = roles.includes('ADMIN') ? 'ADMIN' : roles.includes('MANAGER') ? 'MANAGER' : EMPLOYEE_ROLE;
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      phone: u.phone,
      role,
      roleLabel: STAFF_ROLE_LABELS[role],
      isOwner,
      active: u.status === 'ACTIVE',
      pendingFirstAccess: u.mustChangePassword,
      createdAt: u.createdAt,
    };
  }
}
