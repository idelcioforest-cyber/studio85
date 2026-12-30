import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CUSTOMERS_PAGE_SIZE, CustomerListQueryInput, UpdateCustomerInput } from '@autowash/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { generateTemporaryPassword, hashPassword } from '../../common/utils/crypto.util';
import { CLIENTS_ONLY } from '../../common/utils/client-filter';

/** Só clientes: contas da equipe e da plataforma nunca aparecem nem são alteradas por aqui */
const CLIENTS = CLIENTS_ONLY;

const SELECT = {
  id: true,
  name: true,
  email: true,
  phone: true,
  status: true,
  mustChangePassword: true,
  profileIncomplete: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

type ClientRow = Prisma.UserGetPayload<{ select: typeof SELECT }>;

/** Situação da conta em português simples (é o que o dono precisa saber para ajudar o cliente) */
function situation(u: ClientRow) {
  if (u.status === 'INACTIVE' || u.status === 'SUSPENDED') return { key: 'INACTIVE', label: 'Desativada' };
  if (!u.email) return { key: 'NO_ACCESS', label: 'Sem acesso ao app' };
  if (u.status === 'PENDING_VERIFICATION') return { key: 'PENDING_EMAIL', label: 'Não confirmou o e-mail' };
  if (u.mustChangePassword) return { key: 'TEMP_PASSWORD', label: 'Com senha provisória' };
  if (u.profileIncomplete) return { key: 'INCOMPLETE', label: 'Cadastro incompleto' };
  return { key: 'ACTIVE', label: 'Usando o app' };
}

const view = (u: ClientRow) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  phone: u.phone,
  createdAt: u.createdAt,
  situation: situation(u),
});

/** Clientes do app para o dono: ver, corrigir os dados e gerar senha provisória quando o cliente precisa */
@Injectable()
export class CustomersService {
  constructor(private prisma: PrismaService) {}

  async list({ q, page }: CustomerListQueryInput) {
    const term = q.trim();
    const digits = term.replace(/\D/g, '');
    const filters: Prisma.UserWhereInput[] = term ? [{ name: { contains: term } }, { email: { contains: term } }] : [];
    if (digits.length >= 3) filters.push({ phone: { contains: digits } });
    const where: Prisma.UserWhereInput = filters.length ? { AND: [CLIENTS, { OR: filters }] } : CLIENTS;

    const [total, rows] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        select: SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * CUSTOMERS_PAGE_SIZE,
        take: CUSTOMERS_PAGE_SIZE,
      }),
    ]);
    return { total, page, pageSize: CUSTOMERS_PAGE_SIZE, customers: rows.map(view) };
  }

  async update(id: string, input: UpdateCustomerInput) {
    const user = await this.findClient(id);
    if (!input.email && user.email) throw new BadRequestException('Informe o e-mail: é com ele que o cliente entra no app.');
    if (input.email && input.email !== user.email) {
      const owner = await this.prisma.user.findFirst({ where: { email: input.email, NOT: { id } }, select: { id: true } });
      if (owner) throw new ConflictException('Este e-mail já está em uso por outra conta.');
    }
    const updated = await this.prisma.user.update({
      where: { id },
      data: { name: input.name, email: input.email ?? null, phone: input.phone ?? null },
      select: SELECT,
    });
    return { success: true, message: 'Dados do cliente atualizados.', customer: view(updated) };
  }

  /**
   * Cliente esqueceu a senha ou não recebeu o código: gera uma senha provisória (mostrada uma vez).
   * A anterior para de valer e, no próximo login, o cliente cria uma senha só dele.
   * Quem ainda não tinha confirmado o e-mail fica liberado, porque o dono entrega a senha direto ao cliente.
   */
  async resetPassword(id: string) {
    const user = await this.findClient(id);
    if (!user.email) throw new BadRequestException('Cadastre o e-mail do cliente antes de gerar a senha.');
    if (user.status === 'INACTIVE' || user.status === 'SUSPENDED') throw new BadRequestException('Esta conta está desativada.');

    const temporaryPassword = generateTemporaryPassword();
    await this.prisma.user.update({
      where: { id },
      data: {
        passwordHash: await hashPassword(temporaryPassword),
        mustChangePassword: true,
        passwordResetToken: null,
        passwordResetExpiresAt: null,
        passwordResetAttempts: 0,
        ...(user.status === 'PENDING_VERIFICATION'
          ? { status: 'ACTIVE' as const, emailVerifiedAt: new Date(), emailVerificationCode: null }
          : {}),
      },
    });
    return {
      success: true,
      message: 'Nova senha provisória gerada. A anterior parou de funcionar.',
      email: user.email,
      temporaryPassword,
    };
  }

  /**
   * Excluir cliente. Sem pedido, agendamento nem plano: a conta é apagada por inteiro.
   * Com histórico: a conta sai do app e os dados pessoais são apagados (nome, e-mail, celular, CPF, endereços),
   * mas pedidos e agendamentos continuam nos relatórios com o nome que estava no pedido.
   * Pedido ou agendamento em andamento, ou plano ativo, bloqueia a exclusão.
   */
  async remove(id: string) {
    await this.findClient(id);
    const [openOrders, openAppointments, activePlans, history] = await Promise.all([
      this.prisma.storeOrder.count({ where: { userId: id, status: { in: ['AWAITING_PAYMENT', 'PLACED', 'ACCEPTED', 'READY', 'OUT_FOR_DELIVERY'] } } }),
      this.prisma.appointment.count({ where: { userId: id, status: { in: ['PENDING_PAYMENT', 'CONFIRMED', 'CHECK_IN', 'IN_PROGRESS', 'READY'] } } }),
      this.prisma.customerSubscription.count({ where: { userId: id, status: { in: ['PENDING_CARD', 'ACTIVE'] } } }),
      this.prisma.user.findUniqueOrThrow({
        where: { id },
        select: { _count: { select: { appointments: true, orders: true, storeOrders: true, subscriptions: true, couponRedemptions: true } } },
      }),
    ]);
    if (openOrders || openAppointments) {
      throw new BadRequestException('Este cliente tem pedido ou agendamento em andamento. Conclua ou cancele antes de excluir.');
    }
    if (activePlans) throw new BadRequestException('Este cliente tem plano de lavagem ativo. Cancele o plano antes de excluir.');

    if (Object.values(history._count).every((n) => n === 0)) {
      // Endereços, carros, papéis e aceites saem junto (cascata); a trilha de auditoria fica, sem o vínculo
      await this.prisma.user.delete({ where: { id } });
      return { success: true, message: 'Cliente excluído.' };
    }

    const lockedHash = await hashPassword(generateTemporaryPassword(32));
    await this.prisma.$transaction(async (tx) => {
      // O agendamento guarda uma cópia do endereço de busca: apagar o endereço não muda o histórico
      await tx.address.deleteMany({ where: { userId: id } });
      await tx.vehicle.deleteMany({ where: { userId: id, appointments: { none: {} }, workOrders: { none: {} }, subscriptions: { none: {} } } });
      // Sem papel de cliente, a conta some das listas e dos números de clientes
      await tx.userRole.deleteMany({ where: { userId: id } });
      await tx.user.update({
        where: { id },
        data: {
          name: 'CLIENTE EXCLUÍDO',
          email: null,
          phone: null,
          cpfEncrypted: null,
          cpfLookupHash: null,
          birthDate: null,
          passwordHash: lockedHash,
          status: 'INACTIVE',
          mustChangePassword: false,
          profileIncomplete: false,
          emailVerifiedAt: null,
          emailVerificationCode: null,
          emailVerificationSentAt: null,
          passwordResetToken: null,
          passwordResetExpiresAt: null,
          passwordResetAttempts: 0,
        },
      });
    });
    return { success: true, message: 'Cliente excluído. Os dados pessoais foram apagados; os pedidos e agendamentos continuam nos relatórios.' };
  }

  private async findClient(id: string) {
    const user = await this.prisma.user.findFirst({ where: { AND: [{ id }, CLIENTS] }, select: SELECT });
    if (!user) throw new NotFoundException('Cliente não encontrado.');
    return user;
  }
}
