import { Test, TestingModule } from '@nestjs/testing';
import { JwtModule } from '@nestjs/jwt';
import { BadRequestException, ConflictException, ExecutionContext, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ChangePasswordSchema, UpdateCustomerSchema, UserRole } from '@autowash/shared';
import { AuthService } from '../src/modules/auth/auth.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { MailService } from '../src/modules/mail/mail.service';
import { CustomersService } from '../src/modules/customers/customers.service';
import { CustomersController } from '../src/modules/customers/customers.controller';
import { RolesGuard } from '../src/common/guards/roles.guard';
import { ROLES_KEY } from '../src/common/decorators/roles.decorator';
import { AuditLogInterceptor } from '../src/common/interceptors/audit-log.interceptor';
import { hashPassword, verifyPassword } from '../src/common/utils/crypto.util';

/**
 * Clientes no painel do dono: ver, corrigir os dados e gerar senha provisória.
 * E o cliente logado troca a própria senha (com a senha atual) ou cria a nova depois da provisória.
 */
describe('Clientes: o dono ajuda com a conta e o cliente troca a senha', () => {
  let prisma: PrismaService;
  let auth: AuthService;
  let customers: CustomersService;
  const tag = Date.now();
  const ids: string[] = [];
  const orderIds: string[] = [];
  const NAME = `CLIENTE SUPORTE ${tag}`;

  const mk = async (suffix: string, roleNames: string[], data: Record<string, unknown> = {}) => {
    const roles = Object.fromEntries((await prisma.role.findMany()).map((r) => [r.name, r.id]));
    const user = await prisma.user.create({
      data: {
        name: `${NAME} ${suffix.toUpperCase()}`,
        email: `suporte.${suffix}.${tag}@studio85.test`,
        phone: '51987654321',
        passwordHash: await hashPassword('Antiga@123'),
        status: 'ACTIVE',
        roles: { create: roleNames.map((r) => ({ roleId: roles[r] })) },
        ...data,
      },
    });
    ids.push(user.id);
    return user;
  };

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [JwtModule.register({ secret: 'test_jwt_secret_for_unit_tests_32_chars_long', signOptions: { expiresIn: '1h' } })],
      providers: [AuthService, PrismaService, MailService, CustomersService],
    }).compile();
    prisma = module.get(PrismaService);
    auth = module.get(AuthService);
    customers = module.get(CustomersService);
  });

  afterAll(async () => {
    await prisma.storeOrder.deleteMany({ where: { id: { in: orderIds } } });
    await prisma.vehicle.deleteMany({ where: { userId: { in: ids } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });

  it('1. Só dono e gerente entram na tela de clientes', () => {
    const required = new Reflector().get<UserRole[]>(ROLES_KEY, CustomersController);
    expect(required).toEqual([UserRole.ADMIN, UserRole.MANAGER]);
    const guard = new RolesGuard({ getAllAndOverride: () => required } as unknown as Reflector);
    const ctx = (roles: string[]) =>
      ({ getHandler: () => undefined, getClass: () => undefined, switchToHttp: () => ({ getRequest: () => ({ user: { id: 'u', roles } }) }) }) as unknown as ExecutionContext;
    expect(guard.canActivate(ctx(['ADMIN']))).toBe(true);
    expect(guard.canActivate(ctx(['MANAGER']))).toBe(true);
    expect(() => guard.canActivate(ctx(['ATTENDANT']))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(ctx(['CLIENT']))).toThrow(ForbiddenException);
  });

  it('2. A lista mostra só clientes, com busca por nome, e-mail ou celular e a situação da conta', async () => {
    const ok = await mk('ativo', ['CLIENT'], { phone: '51911112222' });
    await mk('pendente', ['CLIENT'], { status: 'PENDING_VERIFICATION' });
    await mk('provisoria', ['CLIENT'], { mustChangePassword: true });
    await mk('balcao', ['CLIENT'], { email: null, profileIncomplete: true });
    await mk('funcionario', ['CLIENT', 'ATTENDANT']);
    await mk('plataforma', ['CLIENT', 'SUPER_ADMIN']);

    const found = await customers.list({ q: NAME, page: 1 });
    const bySuffix = Object.fromEntries(found.customers.map((c) => [c.name.split(' ').pop(), c.situation.label]));
    expect(found.total).toBe(4);
    expect(bySuffix).toEqual({
      ATIVO: 'Usando o app',
      PENDENTE: 'Não confirmou o e-mail',
      PROVISORIA: 'Com senha provisória',
      BALCAO: 'Sem acesso ao app',
    });
    // Nada de senha, CPF ou papel na resposta
    expect(Object.keys(found.customers[0]).sort()).toEqual(['createdAt', 'email', 'id', 'name', 'phone', 'situation']);

    expect((await customers.list({ q: `suporte.ativo.${tag}`, page: 1 })).customers.map((c) => c.id)).toEqual([ok.id]);
    expect((await customers.list({ q: '(51) 91111-2222', page: 1 })).customers.map((c) => c.id)).toContain(ok.id);
  });

  it('3. O dono corrige nome, e-mail e celular; não mexe em conta da equipe nem deixa e-mail repetido', async () => {
    const client = await mk('edita', ['CLIENT']);
    const other = await mk('outro', ['CLIENT']);
    const staff = await mk('equipe', ['CLIENT', 'ATTENDANT']);

    const body = UpdateCustomerSchema.parse({ name: 'joana souza', email: ` Joana.${tag}@Studio85.test `, phone: '(51) 99876-5432', roles: ['ADMIN'], passwordHash: 'x' });
    expect(body).not.toHaveProperty('roles');
    expect(body).not.toHaveProperty('passwordHash');
    const res = await customers.update(client.id, body);
    expect(res.customer).toMatchObject({ name: 'JOANA SOUZA', email: `joana.${tag}@studio85.test`, phone: '51998765432' });

    await expect(customers.update(client.id, UpdateCustomerSchema.parse({ name: 'Joana', email: other.email, phone: '' }))).rejects.toThrow(ConflictException);
    await expect(customers.update(client.id, UpdateCustomerSchema.parse({ name: 'Joana', email: '', phone: '' }))).rejects.toThrow(BadRequestException);
    await expect(customers.update(staff.id, UpdateCustomerSchema.parse({ name: 'Equipe', email: staff.email, phone: '' }))).rejects.toThrow(NotFoundException);
    expect(UpdateCustomerSchema.safeParse({ name: 'Jo', email: 'x@y.com', phone: '' }).success).toBe(false);
  });

  it('4. Senha provisória: a antiga para de valer, quem não confirmou o e-mail fica liberado e equipe fica de fora', async () => {
    const client = await mk('senha', ['CLIENT'], { status: 'PENDING_VERIFICATION', emailVerificationCode: '123456' });
    const res = await customers.resetPassword(client.id);
    expect(res.email).toBe(client.email);
    expect(res.temporaryPassword).toMatch(/^\S{10}$/);

    const after = await prisma.user.findUniqueOrThrow({ where: { id: client.id } });
    expect(await verifyPassword(after.passwordHash, res.temporaryPassword)).toBe(true);
    expect(await verifyPassword(after.passwordHash, 'Antiga@123')).toBe(false);
    expect(after).toMatchObject({ mustChangePassword: true, status: 'ACTIVE', emailVerificationCode: null, passwordResetToken: null });
    expect(after.emailVerifiedAt).not.toBeNull();

    const staff = await mk('senha-equipe', ['CLIENT', 'MANAGER']);
    await expect(customers.resetPassword(staff.id)).rejects.toThrow(NotFoundException);
    const noEmail = await mk('senha-sem-email', ['CLIENT'], { email: null });
    await expect(customers.resetPassword(noEmail.id)).rejects.toThrow(BadRequestException);
    const off = await mk('senha-desativada', ['CLIENT'], { status: 'INACTIVE' });
    await expect(customers.resetPassword(off.id)).rejects.toThrow(BadRequestException);
  });

  it('5. Depois da provisória, o cliente com cadastro completo só cria a senha nova (sem pedir CPF de novo)', async () => {
    const client = await mk('primeira', ['CLIENT']);
    const { temporaryPassword } = await customers.resetPassword(client.id);
    await expect(auth.setFirstPassword(client.id, { newPassword: temporaryPassword })).rejects.toThrow(BadRequestException);
    const res = await auth.setFirstPassword(client.id, { newPassword: 'Nova@2026x' });
    expect(res.user.mustChangePassword).toBe(false);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: client.id } });
    expect(await verifyPassword(after.passwordHash, 'Nova@2026x')).toBe(true);
    expect(after.mustChangePassword).toBe(false);
    await expect(auth.setFirstPassword(client.id, { newPassword: 'Outra@2026x' })).rejects.toThrow(BadRequestException);

    // Cliente do balcão (cadastro incompleto) continua no "Complete seu cadastro"
    const walkIn = await mk('primeira-balcao', ['CLIENT'], { mustChangePassword: true, profileIncomplete: true });
    await expect(auth.setFirstPassword(walkIn.id, { newPassword: 'Nova@2026x' })).rejects.toThrow(BadRequestException);
  });

  it('6. Trocar a própria senha pede a atual certa e uma nova diferente e forte', async () => {
    const client = await mk('troca', ['CLIENT']);
    await expect(auth.changePassword(client.id, { currentPassword: 'Errada@123', newPassword: 'Nova@2026x' })).rejects.toThrow(BadRequestException);
    await expect(auth.changePassword(client.id, { currentPassword: 'Antiga@123', newPassword: 'Antiga@123' })).rejects.toThrow(BadRequestException);
    const res = await auth.changePassword(client.id, { currentPassword: 'Antiga@123', newPassword: 'Nova@2026x' });
    expect(res.success).toBe(true);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: client.id } });
    expect(await verifyPassword(after.passwordHash, 'Nova@2026x')).toBe(true);
    expect(await verifyPassword(after.passwordHash, 'Antiga@123')).toBe(false);

    expect(ChangePasswordSchema.safeParse({ currentPassword: 'Antiga@123', newPassword: 'fraca' }).success).toBe(false);
    expect(ChangePasswordSchema.safeParse({ currentPassword: '', newPassword: 'Nova@2026x' }).success).toBe(false);

    const temp = await mk('troca-provisoria', ['CLIENT'], { mustChangePassword: true });
    await expect(auth.changePassword(temp.id, { currentPassword: 'Antiga@123', newPassword: 'Nova@2026x' })).rejects.toThrow(BadRequestException);
  });

  it('7. A trilha de auditoria nunca guarda as senhas (atual, nova ou provisória)', () => {
    const interceptor = new AuditLogInterceptor(prisma) as unknown as { sanitizeBody: (b: unknown, m?: boolean) => Record<string, unknown> };
    expect(interceptor.sanitizeBody({ currentPassword: 'Antiga@123', newPassword: 'Nova@2026x' }, true)).toEqual({ currentPassword: '[MASKED]', newPassword: '[MASKED]' });
    expect(interceptor.sanitizeBody({ email: 'a@b.com', temporaryPassword: 'ABC123' })).toEqual({ email: 'a@b.com', temporaryPassword: '[MASKED]' });
  });

  it('8. Excluir cliente: sem histórico apaga tudo; com histórico apaga os dados pessoais e mantém os pedidos', async () => {
    const code = () => `T${tag}${Math.floor(Math.random() * 1e6)}`.slice(-18);
    const extras = async (userId: string) => {
      await prisma.address.create({ data: { userId, street: 'RUA TESTE', number: '1', neighborhood: 'CENTRO', city: 'PORTO ALEGRE', state: 'RS', postalCode: '91740460' } });
      await prisma.vehicle.create({ data: { userId, internalCode: code(), make: 'FIAT', model: 'UNO' } });
    };
    const order = async (userId: string, status: 'DELIVERED' | 'PLACED') => {
      const o = await prisma.storeOrder.create({
        data: {
          code: code(),
          userId,
          status,
          fulfillment: 'PICKUP',
          paymentMethod: 'CASH',
          customerName: 'NOME NO PEDIDO',
          subtotalCents: 1000,
          totalCents: 1000,
          deliveryCode: '1234',
          etaMinMinutes: 10,
          etaMaxMinutes: 20,
          // Dia antigo: não mexe nos números "de hoje" que outros testes conferem ao mesmo tempo
          createdAt: new Date('2001-05-06T15:00:00Z'),
          placedAt: new Date('2001-05-06T15:00:00Z'),
        },
      });
      orderIds.push(o.id);
      return o;
    };

    // Sem histórico: a conta some de vez, com endereço e carro
    const fresh = await mk('exclui-novo', ['CLIENT']);
    await extras(fresh.id);
    expect((await customers.remove(fresh.id)).message).toBe('Cliente excluído.');
    expect(await prisma.user.findUnique({ where: { id: fresh.id } })).toBeNull();
    expect(await prisma.address.count({ where: { userId: fresh.id } })).toBe(0);
    expect(await prisma.vehicle.count({ where: { userId: fresh.id } })).toBe(0);

    // Pedido em andamento bloqueia
    const busy = await mk('exclui-ocupado', ['CLIENT']);
    await order(busy.id, 'PLACED');
    await expect(customers.remove(busy.id)).rejects.toThrow(/em andamento/);

    // Com histórico: dados pessoais apagados, não entra mais, some da lista; o pedido continua com o nome do pedido
    const old = await mk('exclui-antigo', ['CLIENT'], { cpfEncrypted: 'x', cpfLookupHash: `h${tag}`, birthDate: '1990-01-01' });
    await extras(old.id);
    const kept = await order(old.id, 'DELIVERED');
    await customers.remove(old.id);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: old.id }, include: { roles: true } });
    expect(after).toMatchObject({ name: 'CLIENTE EXCLUÍDO', email: null, phone: null, cpfEncrypted: null, cpfLookupHash: null, birthDate: null, status: 'INACTIVE' });
    expect(after.roles).toHaveLength(0);
    expect(await verifyPassword(after.passwordHash, 'Antiga@123')).toBe(false);
    expect(await prisma.address.count({ where: { userId: old.id } })).toBe(0);
    expect(await prisma.storeOrder.findUniqueOrThrow({ where: { id: kept.id } })).toMatchObject({ userId: old.id, customerName: 'NOME NO PEDIDO' });
    expect((await customers.list({ q: `suporte.exclui-antigo.${tag}`, page: 1 })).total).toBe(0);
    await expect(customers.remove(old.id)).rejects.toThrow(NotFoundException);

    // Conta da equipe nunca é excluída por aqui
    const staff = await mk('exclui-equipe', ['CLIENT', 'ADMIN']);
    await expect(customers.remove(staff.id)).rejects.toThrow(NotFoundException);
    expect(await prisma.user.findUnique({ where: { id: staff.id } })).not.toBeNull();
  });
});
