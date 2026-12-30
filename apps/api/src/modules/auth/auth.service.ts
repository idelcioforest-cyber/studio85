import {
  Injectable,
  ConflictException,
  UnauthorizedException,
  BadRequestException,
  ServiceUnavailableException,
  Logger,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../prisma/prisma.service';
import { MailService } from '../mail/mail.service';
import {
  RegisterInput,
  LoginInput,
  VerifyEmailInput,
  ResendCodeInput,
  ForgotPasswordInput,
  ResetPasswordInput,
  CompleteProfileInput,
  FirstPasswordInput,
  UpdateProfileInput,
  ChangePasswordInput,
  UserRole,
  maskCPF,
} from '@autowash/shared';
import { Prisma } from '@prisma/client';
import {
  hashPassword,
  verifyPassword,
  encryptSensitiveData,
  decryptSensitiveData,
  generateLookupHash,
  generateSecureCode,
  timingSafeCompare,
} from '../../common/utils/crypto.util';

const STAFF_ROLES = ['ADMIN', 'MANAGER', 'ATTENDANT', 'WASHER'];

/**
 * Senha errada várias vezes: espera 15 minutos. Conta por e-mail e endereço de quem tenta (10 erros), para que
 * outra pessoa não trave a conta de alguém só sabendo o e-mail; e tem um teto maior por conta (50 erros),
 * contra quem troca de endereço. Entrar com a senha certa ou trocar a senha por "Esqueci minha senha" zera tudo.
 */
const LOGIN_MAX_FAILURES = 10;
const LOGIN_MAX_FAILURES_PER_ACCOUNT = 50;
const LOGIN_WINDOW_MS = 15 * 60_000;
const loginFailures = new Map<string, { count: number; since: number }>();
const loginKeys = (email: string, ip?: string) => [`ip:${ip || '?'}|${email}`, `conta:${email}`];

function loginBlocked(key: string, max: number) {
  const entry = loginFailures.get(key);
  return Boolean(entry && Date.now() - entry.since < LOGIN_WINDOW_MS && entry.count >= max);
}

function assertLoginAllowed(email: string, ip?: string) {
  const [byAddress, byAccount] = loginKeys(email, ip);
  if (loginBlocked(byAddress, LOGIN_MAX_FAILURES) || loginBlocked(byAccount, LOGIN_MAX_FAILURES_PER_ACCOUNT)) {
    throw new HttpException('Muitas tentativas com senha errada. Espere 15 minutos ou use "Esqueci minha senha".', HttpStatus.TOO_MANY_REQUESTS);
  }
}

function recordLoginFailure(email: string, ip?: string) {
  const now = Date.now();
  if (loginFailures.size > 5000) for (const [key, value] of loginFailures) if (now - value.since > LOGIN_WINDOW_MS) loginFailures.delete(key);
  for (const key of loginKeys(email, ip)) {
    const entry = loginFailures.get(key);
    if (!entry || now - entry.since > LOGIN_WINDOW_MS) loginFailures.set(key, { count: 1, since: now });
    else entry.count++;
  }
}

function clearLoginFailures(email: string) {
  for (const key of [...loginFailures.keys()]) if (key === `conta:${email}` || key.endsWith(`|${email}`)) loginFailures.delete(key);
}
const STAFF_SESSION_SECONDS = 16 * 60 * 60;
const CLIENT_SESSION_SECONDS = 24 * 60 * 60;
const CLIENT_REMEMBER_SECONDS = 30 * 24 * 60 * 60;

const RESET_CODE_TTL_MINUTES = 15;
const MAX_RESET_ATTEMPTS = 5;

// HMAC com o segredo do servidor: um vazamento do banco não revela o código (só 1 milhão de combinações)
function resetCodeHash(userId: string, code: string): string {
  return generateLookupHash(`password-reset:${userId}:${code}`);
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private prisma: PrismaService,
    private jwtService: JwtService,
    private mail: MailService,
  ) {}

  /**
   * Autocadastro de cliente com proteção contra enumeração e hashing Argon2id
   */
  async register(input: RegisterInput, ipAddress?: string, userAgent?: string) {
    const lookupHash = generateLookupHash(input.cpf);

    // Checagem de duplicidade por e-mail ou CPF
    const existingUser = await this.prisma.user.findFirst({
      where: {
        OR: [
          { email: input.email },
          { cpfLookupHash: lookupHash },
        ],
      },
      select: { id: true, email: true },
    });

    if (existingUser) {
      // Mensagem genérica para evitar enumeração de contas
      throw new ConflictException(
        'Já existe uma conta cadastrada com os dados informados. Tente fazer login ou recuperar a senha.',
      );
    }

    // 1. Criptografa dados sensíveis
    const passwordHash = await hashPassword(input.password);
    const cpfEncrypted = encryptSensitiveData(input.cpf);
    const verificationCode = generateSecureCode();

    // 2. Busca ou cria papel padrão CLIENT
    let clientRole = await this.prisma.role.findUnique({
      where: { name: UserRole.CLIENT },
    });

    if (!clientRole) {
      clientRole = await this.prisma.role.create({
        data: {
          name: UserRole.CLIENT,
          description: 'Cliente final do lava-rápido',
        },
      });
    }

    // 3. Criação atômica do usuário e vínculos
    const user = await this.prisma.$transaction(async (tx) => {
      const newUser = await tx.user.create({
        data: {
          name: input.name,
          email: input.email,
          phone: input.phone,
          cpfEncrypted,
          cpfLookupHash: lookupHash,
          passwordHash,
          status: 'PENDING_VERIFICATION',
          emailVerificationCode: verificationCode,
          emailVerificationSentAt: new Date(),
          roles: {
            create: {
              roleId: clientRole.id,
            },
          },
        },
        select: {
          id: true,
          name: true,
          email: true,
          status: true,
        },
      });

      // Registro de aceite dos Termos de Uso e da Política de Privacidade (LGPD)
      const acceptedDocs = await tx.legalDocument.findMany({
        where: { slug: { in: ['terms_of_use', 'privacy_policy'] }, isActive: true },
      });

      for (const doc of acceptedDocs) {
        await tx.legalAcceptance.create({
          data: {
            userId: newUser.id,
            documentId: doc.id,
            documentVersion: doc.version,
            ipAddress,
            userAgent: userAgent?.slice(0, 255),
          },
        });
      }

      return newUser;
    });

    // A conta já existe: se o e-mail falhar, o cliente pede outro código na mesma tela
    let mailSent = true;
    try {
      await this.mail.sendVerificationCode(user.email!, user.name, verificationCode);
    } catch (error) {
      mailSent = false;
      this.logger.error(`Falha ao enviar o código de verificação para ${user.email}: ${(error as Error).message}`);
    }

    return {
      success: true,
      message: mailSent
        ? 'Cadastro realizado com sucesso. Insira o código enviado ao seu e-mail para ativar a conta.'
        : 'Cadastro realizado, mas não conseguimos enviar o e-mail agora. Toque em "Reenviar código" em instantes.',
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
      },
      // Sem provedor de e-mail em desenvolvimento: devolve o código para permitir testar o fluxo localmente
      ...(process.env.NODE_ENV === 'development' && process.env.MAIL_DRIVER === 'mock'
        ? { devVerificationCode: verificationCode }
        : {}),
    };
  }

  /**
   * Verificação de e-mail por código de uso único (6 dígitos)
   */
  async verifyEmail(input: VerifyEmailInput) {
    const user = await this.prisma.user.findUnique({
      where: { email: input.email },
      select: {
        id: true,
        email: true,
        status: true,
        emailVerificationCode: true,
        emailVerificationSentAt: true,
      },
    });

    if (!user || !user.emailVerificationCode) {
      throw new BadRequestException('Código de verificação inválido ou expirado.');
    }

    // Valida expiração do código (15 minutos)
    const now = new Date();
    const sentAt = user.emailVerificationSentAt ? new Date(user.emailVerificationSentAt) : new Date(0);
    const diffMinutes = (now.getTime() - sentAt.getTime()) / (1000 * 60);

    if (diffMinutes > 15) {
      throw new BadRequestException('O código expirou. Solicite um novo código de verificação.');
    }

    // Comparação em tempo constante (anti-timing attack)
    const isValidCode = timingSafeCompare(user.emailVerificationCode, input.code);
    if (!isValidCode) {
      throw new BadRequestException('Código de verificação incorreto.');
    }

    // Ativação da conta
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        status: 'ACTIVE',
        emailVerifiedAt: now,
        emailVerificationCode: null,
      },
    });

    return {
      success: true,
      message: 'E-mail verificado com sucesso. Você já pode acessar a plataforma.',
    };
  }

  /**
   * Reenvio de código de verificação com cooldown de 60 segundos
   */
  async resendVerificationCode(input: ResendCodeInput) {
    const user = await this.prisma.user.findUnique({
      where: { email: input.email },
      select: {
        id: true,
        name: true,
        email: true,
        status: true,
        emailVerifiedAt: true,
        emailVerificationSentAt: true,
      },
    });

    // Se o usuário não existir ou já estiver verificado, responde com sucesso genérico (evita enumeração)
    if (!user || user.emailVerifiedAt) {
      return {
        success: true,
        message: 'Se a conta existir e estiver pendente, um novo código foi enviado.',
      };
    }

    // Cooldown de 60 segundos
    if (user.emailVerificationSentAt) {
      const diffSeconds = (Date.now() - new Date(user.emailVerificationSentAt).getTime()) / 1000;
      if (diffSeconds < 60) {
        throw new BadRequestException(
          `Aguarde ${Math.ceil(60 - diffSeconds)} segundos antes de solicitar um novo código.`,
        );
      }
    }

    const newCode = generateSecureCode();
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        emailVerificationCode: newCode,
        emailVerificationSentAt: new Date(),
      },
    });

    try {
      await this.mail.sendVerificationCode(user.email!, user.name, newCode);
    } catch (error) {
      this.logger.error(`Falha ao reenviar o código de verificação para ${user.email}: ${(error as Error).message}`);
      throw new ServiceUnavailableException('Não foi possível enviar o e-mail agora. Tente novamente em 1 minuto.');
    }

    return {
      success: true,
      message: 'Novo código de verificação enviado.',
      ...(process.env.NODE_ENV === 'development' && process.env.MAIL_DRIVER === 'mock'
        ? { devVerificationCode: newCode }
        : {}),
    };
  }

  /**
   * "Esqueci minha senha": envia um código de 6 dígitos por e-mail.
   * A resposta é sempre a mesma, exista ou não a conta (evita descobrir e-mails cadastrados).
   */
  async forgotPassword(input: ForgotPasswordInput) {
    const genericResponse = {
      success: true,
      message: 'Se houver uma conta com este e-mail, enviamos um código para criar uma nova senha.',
    };

    const user = await this.prisma.user.findUnique({
      where: { email: input.email },
      select: { id: true, name: true, email: true, status: true, passwordResetExpiresAt: true },
    });
    if (!user || !user.email || user.status === 'SUSPENDED' || user.status === 'INACTIVE') {
      return genericResponse;
    }

    // Um código por minuto: pedidos repetidos dentro do intervalo não disparam outro e-mail
    const sentAt = user.passwordResetExpiresAt
      ? user.passwordResetExpiresAt.getTime() - RESET_CODE_TTL_MINUTES * 60_000
      : 0;
    if (Date.now() - sentAt < 60_000) return genericResponse;

    const code = generateSecureCode();
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        passwordResetToken: resetCodeHash(user.id, code),
        passwordResetExpiresAt: new Date(Date.now() + RESET_CODE_TTL_MINUTES * 60_000),
        passwordResetAttempts: 0,
      },
    });

    try {
      await this.mail.sendPasswordResetCode(user.email, user.name, code);
    } catch (error) {
      this.logger.error(`Falha ao enviar o código de nova senha para ${user.email}: ${(error as Error).message}`);
      throw new ServiceUnavailableException('Não foi possível enviar o e-mail agora. Tente novamente em 1 minuto.');
    }

    return {
      ...genericResponse,
      ...(process.env.NODE_ENV === 'development' && process.env.MAIL_DRIVER === 'mock' ? { devResetCode: code } : {}),
    };
  }

  /**
   * Cria a nova senha com o código recebido por e-mail. Receber o código também comprova o e-mail,
   * então uma conta que ainda aguardava verificação fica ativa.
   */
  async resetPassword(input: ResetPasswordInput) {
    const invalid = 'Código inválido ou expirado. Peça um novo código.';
    const user = await this.prisma.user.findUnique({
      where: { email: input.email },
      select: {
        id: true,
        status: true,
        emailVerifiedAt: true,
        passwordResetToken: true,
        passwordResetExpiresAt: true,
        passwordResetAttempts: true,
      },
    });
    if (!user || !user.passwordResetToken || !user.passwordResetExpiresAt || user.passwordResetExpiresAt < new Date()) {
      throw new BadRequestException(invalid);
    }
    if (user.status === 'SUSPENDED' || user.status === 'INACTIVE') {
      throw new BadRequestException(invalid);
    }

    if (!timingSafeCompare(user.passwordResetToken, resetCodeHash(user.id, input.code))) {
      const attempts = user.passwordResetAttempts + 1;
      const exhausted = attempts >= MAX_RESET_ATTEMPTS;
      await this.prisma.user.update({
        where: { id: user.id },
        data: exhausted
          ? { passwordResetToken: null, passwordResetExpiresAt: null, passwordResetAttempts: 0 }
          : { passwordResetAttempts: attempts },
      });
      throw new BadRequestException(
        exhausted ? 'Muitas tentativas com código errado. Peça um novo código.' : 'Código incorreto.',
      );
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash: await hashPassword(input.newPassword),
        passwordResetToken: null,
        passwordResetExpiresAt: null,
        passwordResetAttempts: 0,
        mustChangePassword: false,
        ...(user.status === 'PENDING_VERIFICATION'
          ? { status: 'ACTIVE' as const, emailVerifiedAt: user.emailVerifiedAt ?? new Date(), emailVerificationCode: null }
          : {}),
      },
    });

    // Quem travou a conta errando a senha não segura o dono depois da troca
    clearLoginFailures(input.email.trim().toLowerCase());
    return { success: true, message: 'Senha alterada. Você já pode entrar com a nova senha.' };
  }

  /**
   * Login seguro com verificação de credenciais e geração de tokens
   */
  async login(input: LoginInput, ip?: string) {
    const email = input.email.trim().toLowerCase();
    assertLoginAllowed(email, ip);
    const user = await this.prisma.user.findUnique({
      where: { email: input.email },
      include: {
        roles: {
          include: {
            role: true,
          },
        },
      },
    });

    if (!user) {
      recordLoginFailure(email, ip);
      throw new UnauthorizedException('Credenciais inválidas.');
    }

    const isPasswordValid = await verifyPassword(user.passwordHash, input.password);
    if (!isPasswordValid) {
      recordLoginFailure(email, ip);
      throw new UnauthorizedException('Credenciais inválidas.');
    }
    clearLoginFailures(email);

    if (user.status === 'PENDING_VERIFICATION') {
      throw new UnauthorizedException('Sua conta ainda não foi ativada. Verifique o código em seu e-mail.');
    }

    if (user.status !== 'ACTIVE') {
      throw new UnauthorizedException('Sua conta está desativada ou suspensa. Contate o suporte.');
    }

    const roles = user.roles.map((r) => r.role.name);

    const payload = {
      sub: user.id,
      email: user.email,
      roles,
    };

    // Equipe: um turno inteiro (16h). Cliente: 30 dias se pediu para manter conectado, senão 1 dia.
    const isStaff = roles.some((role) => STAFF_ROLES.includes(role));
    const remember = input.remember !== false;
    const sessionSeconds = isStaff ? STAFF_SESSION_SECONDS : remember ? CLIENT_REMEMBER_SECONDS : CLIENT_SESSION_SECONDS;
    const accessToken = this.jwtService.sign(payload, { expiresIn: sessionSeconds });

    return {
      success: true,
      accessToken,
      // Sem "manter conectado", o cookie some ao fechar o navegador (o token continua com prazo)
      cookieMaxAgeMs: remember ? sessionSeconds * 1000 : undefined,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        roles,
        mustChangePassword: user.mustChangePassword,
        profileIncomplete: user.profileIncomplete,
      },
    };
  }

  /**
   * Primeiro acesso de cliente cadastrado pela equipe: troca a senha provisória e completa os dados
   */
  async completeProfile(userId: string, input: CompleteProfileInput, ipAddress?: string, userAgent?: string) {
    // Só no primeiro acesso: depois disso, trocar senha ou CPF por aqui dispensaria a senha atual
    const current = await this.prisma.user.findUnique({ where: { id: userId }, select: { mustChangePassword: true, profileIncomplete: true } });
    if (!current?.mustChangePassword && !current?.profileIncomplete) throw new BadRequestException('Seu cadastro já está completo.');
    const lookupHash = generateLookupHash(input.cpf);
    const cpfOwner = await this.prisma.user.findFirst({
      where: { cpfLookupHash: lookupHash, NOT: { id: userId } },
      select: { id: true },
    });
    if (cpfOwner) {
      throw new ConflictException('Este CPF já está cadastrado em outra conta. Fale com o Studio 85.');
    }

    const passwordHash = await hashPassword(input.newPassword);
    const user = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id: userId },
        data: {
          name: input.name,
          phone: input.phone,
          cpfEncrypted: encryptSensitiveData(input.cpf),
          cpfLookupHash: lookupHash,
          passwordHash,
          mustChangePassword: false,
          profileIncomplete: false,
        },
        include: { roles: { include: { role: true } } },
      });

      const docs = await tx.legalDocument.findMany({
        where: { slug: { in: ['terms_of_use', 'privacy_policy'] }, isActive: true },
      });
      for (const doc of docs) {
        await tx.legalAcceptance.create({
          data: {
            userId,
            documentId: doc.id,
            documentVersion: doc.version,
            ipAddress,
            userAgent: userAgent?.slice(0, 255),
          },
        });
      }
      return updated;
    });

    return {
      success: true,
      message: 'Cadastro concluído. Sua nova senha já está valendo.',
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        roles: user.roles.map((r) => r.role.name),
        mustChangePassword: false,
        profileIncomplete: false,
      },
    };
  }

  /**
   * Primeiro acesso do funcionário cadastrado pelo dono: troca a senha provisória pela própria (sem pedir CPF)
   */
  async setFirstPassword(userId: string, input: FirstPasswordInput) {
    const current = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { roles: { include: { role: true } } },
    });
    if (!current) throw new UnauthorizedException('Sessão inválida.');
    const roles = current.roles.map((r) => r.role.name);
    // Funcionário novo ou cliente com cadastro completo que recebeu senha provisória do dono:
    // só cria a senha própria (quem ainda não tem CPF e aceite dos termos passa pelo "Complete seu cadastro")
    if (!current.mustChangePassword || current.profileIncomplete) {
      throw new BadRequestException('Sua senha já foi criada.');
    }
    if (await verifyPassword(current.passwordHash, input.newPassword)) {
      throw new BadRequestException('Crie uma senha diferente da provisória.');
    }

    const user = await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash: await hashPassword(input.newPassword), mustChangePassword: false },
    });

    return {
      success: true,
      message: roles.some((role) => STAFF_ROLES.includes(role)) ? 'Senha criada. Bom trabalho!' : 'Senha criada. Use a nova senha nas próximas vezes.',
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        roles,
        mustChangePassword: false,
        profileIncomplete: false,
      },
    };
  }

  /**
   * Obtém os dados completos do usuário logado
   */
  /** "Meus dados": o que o cliente confere na conta. O CPF volta só mascarado (123.***.***-45). */
  /** Quem está logado troca a própria senha, confirmando a atual */
  async changePassword(userId: string, input: ChangePasswordInput) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true, mustChangePassword: true } });
    if (!user) throw new UnauthorizedException('Sessão inválida.');
    if (user.mustChangePassword) throw new BadRequestException('Crie sua senha na janela de primeiro acesso.');
    if (!(await verifyPassword(user.passwordHash, input.currentPassword))) {
      throw new BadRequestException('A senha atual não confere. Se esqueceu, saia e use "Esqueci minha senha".');
    }
    if (input.currentPassword === input.newPassword) throw new BadRequestException('A nova senha precisa ser diferente da atual.');

    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash: await hashPassword(input.newPassword), passwordResetToken: null, passwordResetExpiresAt: null, passwordResetAttempts: 0 },
    });
    return { success: true, message: 'Senha trocada. Use a nova senha na próxima vez que entrar.' };
  }

  async profile(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true, phone: true, cpfEncrypted: true } });
    if (!user) throw new UnauthorizedException('Usuário não encontrado.');
    let cpf: string | null = null;
    if (user.cpfEncrypted) {
      try {
        cpf = maskCPF(decryptSensitiveData(user.cpfEncrypted));
      } catch {
        cpf = '***.***.***-**';
      }
    }
    return { name: user.name, email: user.email, phone: user.phone, cpf };
  }

  /**
   * O cliente corrige nome e celular. O CPF só entra se a conta ainda não tem: trocar um CPF já gravado
   * (ou o e-mail, que é o login) fica com a equipe, que confere quem está pedindo.
   */
  async updateProfile(userId: string, input: UpdateProfileInput) {
    const current = await this.prisma.user.findUnique({ where: { id: userId }, select: { cpfEncrypted: true } });
    if (!current) throw new UnauthorizedException('Usuário não encontrado.');
    const data: Prisma.UserUpdateInput = { name: input.name, phone: input.phone };
    if (input.cpf) {
      if (current.cpfEncrypted) throw new BadRequestException('O CPF já está na sua conta. Para corrigir, fale com o Studio 85.');
      const lookupHash = generateLookupHash(input.cpf);
      const owner = await this.prisma.user.findFirst({ where: { cpfLookupHash: lookupHash, NOT: { id: userId } }, select: { id: true } });
      if (owner) throw new ConflictException('Este CPF já está cadastrado em outra conta. Fale com o Studio 85.');
      data.cpfEncrypted = encryptSensitiveData(input.cpf);
      data.cpfLookupHash = lookupHash;
    }
    try {
      await this.prisma.user.update({ where: { id: userId }, data });
    } catch (error) {
      // Outra conta gravou o mesmo CPF ao mesmo tempo
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Este CPF já está cadastrado em outra conta. Fale com o Studio 85.');
      }
      throw error;
    }
    return { success: true, message: 'Seus dados foram salvos.', profile: await this.profile(userId) };
  }

  async getMe(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        roles: {
          include: {
            role: true,
          },
        },
        addresses: {
          orderBy: { isDefault: 'desc' },
        },
        vehicles: {
          where: { status: 'ACTIVE' },
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!user) {
      throw new UnauthorizedException('Usuário não encontrado.');
    }

    return user;
  }
}
