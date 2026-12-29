import { Test, TestingModule } from '@nestjs/testing';
import { JwtModule } from '@nestjs/jwt';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { UpdateProfileSchema } from '@autowash/shared';
import { AuthService } from '../src/modules/auth/auth.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { MailService } from '../src/modules/mail/mail.service';
import { decryptSensitiveData, encryptSensitiveData, generateLookupHash } from '../src/common/utils/crypto.util';

/** CPF válido aleatório (não colide com contas do banco de desenvolvimento) */
function randomCpf(): string {
  const n = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10));
  const dv = (arr: number[]) => {
    const s = arr.reduce((acc, d, i) => acc + d * (arr.length + 1 - i), 0);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  n.push(dv(n));
  n.push(dv(n));
  return n.join('');
}

describe('Meus dados (o cliente confere e corrige a conta)', () => {
  let auth: AuthService;
  let prisma: PrismaService;
  const tag = Date.now();
  const ids: string[] = [];

  const newUser = async (suffix: string, cpf: string | null) => {
    const user = await prisma.user.create({
      data: {
        name: 'CLIENTE PERFIL',
        email: `perfil.${suffix}.${tag}@studio85.test`,
        phone: '51988887777',
        passwordHash: 'x',
        status: 'ACTIVE',
        ...(cpf ? { cpfEncrypted: encryptSensitiveData(cpf), cpfLookupHash: generateLookupHash(cpf) } : {}),
      },
    });
    ids.push(user.id);
    return user;
  };

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [JwtModule.register({ secret: 'test_jwt_secret_for_unit_tests_32_chars_long', signOptions: { expiresIn: '1h' } })],
      providers: [AuthService, PrismaService, MailService],
    }).compile();
    auth = module.get(AuthService);
    prisma = module.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });

  it('mostra nome, e-mail, celular e o CPF só mascarado', async () => {
    const cpf = randomCpf();
    const withCpf = await newUser('com', cpf);
    expect(await auth.profile(withCpf.id)).toEqual({
      name: 'CLIENTE PERFIL',
      email: withCpf.email,
      phone: '51988887777',
      cpf: `${cpf.slice(0, 3)}.***.***-${cpf.slice(9)}`,
    });
    const without = await newUser('sem', null);
    expect((await auth.profile(without.id)).cpf).toBeNull();
  });

  it('corrige nome e celular; o formulário não muda e-mail nem papel na conta', async () => {
    const user = await newUser('troca', null);
    const body = UpdateProfileSchema.parse({ name: 'Maria da Silva', phone: '51999990000', email: 'outro@studio85.test', roles: ['ADMIN'] });
    expect(body).not.toHaveProperty('email');
    expect(body).not.toHaveProperty('roles');
    const result = await auth.updateProfile(user.id, body);
    expect(result.profile).toMatchObject({ name: 'MARIA DA SILVA', phone: '51999990000', email: user.email });
    expect(UpdateProfileSchema.safeParse({ name: 'Maria', phone: '123' }).success).toBe(false);
    expect(UpdateProfileSchema.safeParse({ name: 'Maria', phone: '51999990000', cpf: '11111111111' }).success).toBe(false);
  });

  it('CPF: entra quando a conta não tem; não troca o que já tem; não repete o de outra conta', async () => {
    const cpf = randomCpf();
    const user = await newUser('cpf', null);
    const added = await auth.updateProfile(user.id, UpdateProfileSchema.parse({ name: 'Cliente Perfil', phone: '51988887777', cpf }));
    expect(added.profile.cpf).toBe(`${cpf.slice(0, 3)}.***.***-${cpf.slice(9)}`);
    const saved = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(decryptSensitiveData(saved.cpfEncrypted!)).toBe(cpf);
    expect(saved.cpfLookupHash).toBe(generateLookupHash(cpf));

    // Já tem CPF: corrigir fica com a equipe
    await expect(auth.updateProfile(user.id, UpdateProfileSchema.parse({ name: 'Cliente Perfil', phone: '51988887777', cpf: randomCpf() }))).rejects.toBeInstanceOf(
      BadRequestException,
    );

    // CPF de outra conta
    const other = await newUser('outro', null);
    await expect(auth.updateProfile(other.id, UpdateProfileSchema.parse({ name: 'Outro', phone: '51988887777', cpf }))).rejects.toBeInstanceOf(ConflictException);
    expect((await auth.profile(other.id)).cpf).toBeNull();
  });
});
