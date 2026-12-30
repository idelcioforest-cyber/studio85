import {
  Controller,
  Post,
  Get,
  Patch,
  Body,
  Res,
  Req,
  HttpCode,
  HttpStatus,
  UseGuards,
  UsePipes,
} from '@nestjs/common';
import { Response, Request } from 'express';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import {
  RegisterSchema,
  RegisterInput,
  LoginSchema,
  LoginInput,
  VerifyEmailSchema,
  VerifyEmailInput,
  ResendCodeSchema,
  ResendCodeInput,
  ForgotPasswordSchema,
  ForgotPasswordInput,
  ResetPasswordSchema,
  ResetPasswordInput,
  CompleteProfileSchema,
  CompleteProfileInput,
  FirstPasswordSchema,
  FirstPasswordInput,
  UpdateProfileSchema,
  UpdateProfileInput,
  ChangePasswordSchema,
  ChangePasswordInput,
} from '@autowash/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';

@ApiTags('Autenticação & Contas')
@Controller('auth')
export class AuthController {
  constructor(private authService: AuthService) {}

  @Public()
  @Post('register')
  @Throttle({ default: { limit: 8, ttl: 60_000 } })
  @ApiOperation({ summary: 'Autocadastro de cliente' })
  @ApiResponse({ status: 201, description: 'Cadastro iniciado com sucesso' })
  @ApiResponse({ status: 409, description: 'Dados já cadastrados no sistema' })
  async register(
    @Body(new ZodValidationPipe(RegisterSchema)) body: RegisterInput,
    @Req() req: Request,
  ) {
    const ip = req.ip || req.socket.remoteAddress;
    const userAgent = req.headers['user-agent'];
    return this.authService.register(body, ip, userAgent);
  }

  @Public()
  @Post('verify-email')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Validação do código de e-mail de 6 dígitos' })
  async verifyEmail(
    @Body(new ZodValidationPipe(VerifyEmailSchema)) body: VerifyEmailInput,
  ) {
    return this.authService.verifyEmail(body);
  }

  @Public()
  @Post('resend-code')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reenvio de código de verificação' })
  async resendCode(
    @Body(new ZodValidationPipe(ResendCodeSchema)) body: ResendCodeInput,
  ) {
    return this.authService.resendVerificationCode(body);
  }

  @Public()
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Envia por e-mail o código para criar uma nova senha' })
  async forgotPassword(
    @Body(new ZodValidationPipe(ForgotPasswordSchema)) body: ForgotPasswordInput,
  ) {
    return this.authService.forgotPassword(body);
  }

  @Public()
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Cria a nova senha com o código recebido por e-mail' })
  async resetPassword(
    @Body(new ZodValidationPipe(ResetPasswordSchema)) body: ResetPasswordInput,
  ) {
    return this.authService.resetPassword(body);
  }

  @Public()
  @Post('login')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Login seguro de usuário' })
  async login(
    @Body(new ZodValidationPipe(LoginSchema)) body: LoginInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { accessToken, cookieMaxAgeMs, ...result } = await this.authService.login(body, req.ip || req.socket.remoteAddress);

    // Cookie seguro HttpOnly/SameSite para proteção contra roubo de tokens via XSS
    res.cookie('autowash_access_token', accessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: cookieMaxAgeMs,
    });

    // O token fica só no cookie HttpOnly: o JavaScript da página nunca o vê
    return result;
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Logout e revogação da sessão' })
  async logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie('autowash_access_token', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
    });

    return {
      success: true,
      message: 'Sessão encerrada com sucesso.',
    };
  }

  @Post('complete-profile')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Primeiro acesso: trocar a senha provisória e completar os dados' })
  async completeProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(CompleteProfileSchema)) body: CompleteProfileInput,
    @Req() req: Request,
  ) {
    return this.authService.completeProfile(user.id, body, req.ip || req.socket.remoteAddress, req.headers['user-agent']);
  }

  @Post('first-password')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Primeiro acesso do funcionário: criar a própria senha' })
  async firstPassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(FirstPasswordSchema)) body: FirstPasswordInput,
  ) {
    return this.authService.setFirstPassword(user.id, body);
  }

  @UseGuards(JwtAuthGuard)
  @Get('profile')
  @ApiOperation({ summary: 'Meus dados: nome, e-mail, celular e CPF mascarado' })
  async getProfile(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.profile(user.id);
  }

  @UseGuards(JwtAuthGuard)
  @Patch('profile')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Meus dados: corrigir nome e celular (CPF só se a conta não tem)' })
  async updateProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(UpdateProfileSchema)) body: UpdateProfileInput,
  ) {
    return this.authService.updateProfile(user.id, body);
  }

  @UseGuards(JwtAuthGuard)
  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Trocar a própria senha (pede a senha atual)' })
  async changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(ChangePasswordSchema)) body: ChangePasswordInput,
  ) {
    return this.authService.changePassword(user.id, body);
  }

  @UseGuards(JwtAuthGuard)
  @Get('me')
  @ApiOperation({ summary: 'Perfil do usuário autenticado' })
  async getMe(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.getMe(user.id);
  }
}
