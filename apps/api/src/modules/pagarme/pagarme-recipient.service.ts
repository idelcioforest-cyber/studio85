import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { PaymentRecipient } from '@prisma/client';
import { PaymentRecipientInput } from '@autowash/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { decryptSensitiveData, encryptSensitiveData } from '../../common/utils/crypto.util';
import { PagarmeClient, PagarmeError, PagarmeRecipient } from './pagarme.client';
import { pagarmeConfig } from './pagarme.config';

export interface StoredPartner {
  name: string;
  email: string;
  cpf: string;
  birthdate: string;
  incomeCents: number;
  occupation: string;
}

const STATUS_LABELS: Record<string, string> = {
  registration: 'Em cadastro',
  affiliation: 'Em análise',
  active: 'Liberado',
  refused: 'Recusado',
  suspended: 'Suspenso',
  blocked: 'Bloqueado',
  inactive: 'Inativo',
};

const toBrDate = (iso: string) => {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
};
const mask = (last4: string) => `•••${last4}`;

// Sem webhook cadastrado, a situação do recebedor é conferida na API: em análise a cada 10 min, liberado a cada 6 h
const PENDING_CHECK_MS = 10 * 60 * 1000;
const ACTIVE_CHECK_MS = 6 * 60 * 60 * 1000;
// O Pagar.me aceita no máximo 29 caracteres no nome do titular da conta
const HOLDER_NAME_MAX = 29;

/**
 * Recebedor do lava-jato no Pagar.me: cadastro (PF/PJ + conta bancária), link de verificação
 * de identidade (KYC) e status. O checkout online só abre com o recebedor "active".
 */
@Injectable()
export class PagarmeRecipientService {
  private readonly logger = new Logger(PagarmeRecipientService.name);
  private lastCheck = 0;

  constructor(
    private prisma: PrismaService,
    private client: PagarmeClient,
  ) {}

  current() {
    return this.prisma.paymentRecipient.findFirst({ orderBy: { createdAt: 'asc' } });
  }

  /** Recebedor do lava-jato liberado no Pagar.me, ou null */
  async activeWasher(): Promise<PaymentRecipient | null> {
    const recipient = await this.current();
    return recipient?.status === 'active' && recipient.pagarmeRecipientId ? recipient : null;
  }

  /** Checkout online aberto: Pagar.me pronto, recebedor (ou modo temporário) e o pagamento no app ligado pelo dono */
  async isActive(): Promise<boolean> {
    if (!pagarmeConfig.configured) return false;
    if (!(await this.ownerEnabled())) return false;
    return Boolean(await this.activeWasher()) || pagarmeConfig.fallbackToPlatform;
  }

  /** Chave "Pagamento no app" em Configurações */
  async ownerEnabled(): Promise<boolean> {
    const settings = await this.prisma.businessSettings.findFirst({ select: { onlinePaymentsEnabled: true } });
    return settings?.onlinePaymentsEnabled ?? true;
  }

  /** Comissão da plataforma: definida só no servidor (PAGARME_PLATFORM_FEE_PERCENT), nunca pelo lava-jato */
  feePercentFor(_recipient: PaymentRecipient | null): number {
    return pagarmeConfig.platformFeePercent;
  }

  async adminView() {
    const [recipient, ownerEnabled] = await Promise.all([this.current(), this.ownerEnabled()]);
    return {
      configured: pagarmeConfig.configured,
      ownerEnabled,
      apiReady: pagarmeConfig.apiReady,
      fallbackToPlatform: pagarmeConfig.fallbackToPlatform,
      // O que falta para o checkout abrir (o painel mostra em linguagem simples)
      missing: [
        !pagarmeConfig.secretKey && 'PAGARME_SECRET_KEY',
        !pagarmeConfig.publicKey && 'PAGARME_PUBLIC_KEY',
        !pagarmeConfig.platformRecipientId && 'PAGARME_PLATFORM_RECIPIENT_ID',
      ].filter(Boolean) as string[],
      platformFeePercent: this.feePercentFor(recipient),
      // Vendas da conveniência: comissão própria (hoje nenhuma)
      storeFeePercent: pagarmeConfig.storeFeePercent,
      recipient: recipient ? this.toDto(recipient) : null,
    };
  }

  /**
   * Salva o cadastro. Na primeira vez também cria o recebedor no Pagar.me e o link de verificação.
   * Depois de criado, o Pagar.me só aceita trocar a conta bancária; os dados cadastrais ficam como estão.
   */
  async save(input: PaymentRecipientInput) {
    const existing = await this.current();
    if (existing?.pagarmeRecipientId && existing.documentEncrypted && decryptSensitiveData(existing.documentEncrypted) !== input.document) {
      throw new BadRequestException('O CPF/CNPJ do recebedor já enviado ao Pagar.me não pode ser trocado por aqui.');
    }

    const data = {
      type: input.type,
      name: input.name,
      tradingName: input.type === 'corporation' ? input.tradingName ?? null : null,
      email: input.email,
      documentEncrypted: encryptSensitiveData(input.document),
      documentLast4: input.document.slice(-4),
      phone: input.phone,
      birthOrFoundingDate: input.birthOrFoundingDate,
      incomeCents: input.incomeCents,
      professionalOccupation: input.professionalOccupation ?? null,
      street: input.street,
      streetNumber: input.streetNumber,
      complement: input.complement || null,
      neighborhood: input.neighborhood,
      city: input.city,
      state: input.state,
      zipCode: input.zipCode,
      partnerEncrypted: input.type === 'corporation' && input.partner ? encryptSensitiveData(JSON.stringify(input.partner)) : null,
      bankHolderName: input.bankHolderName,
      bankCode: input.bankCode,
      branchNumber: input.branchNumber,
      branchCheckDigit: input.branchCheckDigit || null,
      accountEncrypted: encryptSensitiveData(input.accountNumber),
      accountLast4: input.accountNumber.slice(-4),
      accountCheckDigit: input.accountCheckDigit,
      accountType: input.accountType,
    };
    const saved = existing
      ? await this.prisma.paymentRecipient.update({ where: { id: existing.id }, data })
      : await this.prisma.paymentRecipient.create({ data });

    if (!pagarmeConfig.apiReady) {
      return {
        ...(await this.adminView()),
        message: 'Dados salvos. Falta configurar a chave do Pagar.me no servidor para enviar o cadastro.',
      };
    }

    try {
      if (!saved.pagarmeRecipientId) {
        const remote = await this.client.createRecipient(this.recipientPayload(saved, input));
        await this.prisma.paymentRecipient.update({
          where: { id: saved.id },
          data: { pagarmeRecipientId: remote.id, status: remote.status, kycStatus: remote.kyc_details?.status ?? null, lastError: null },
        });
        const kyc = await this.generateKyc().catch((error) => {
          this.logger.warn(`Link de verificação não gerado: ${(error as Error).message}`);
          return null;
        });
        return {
          ...(await this.adminView()),
          message: kyc
            ? 'Recebedor criado no Pagar.me. Agora faça a verificação de identidade pelo link abaixo.'
            : `Recebedor criado no Pagar.me. Agora falta a verificação de identidade: o Pagar.me manda um e-mail para ${saved.email} pedindo um documento com foto e uma selfie (confira também o spam).`,
        };
      }

      await this.client.updateRecipientBankAccount(saved.pagarmeRecipientId, this.bankAccountPayload(saved, input.accountNumber, input.document));
      await this.prisma.paymentRecipient.update({ where: { id: saved.id }, data: { lastError: null } });
      return {
        ...(await this.adminView()),
        message: 'Conta bancária atualizada. Os dados cadastrais já enviados ao Pagar.me continuam os mesmos.',
      };
    } catch (error) {
      const message = error instanceof PagarmeError ? error.message : 'Falha ao falar com o Pagar.me.';
      await this.prisma.paymentRecipient.update({ where: { id: saved.id }, data: { lastError: message.slice(0, 2000) } });
      throw new BadRequestException(`Dados salvos, mas o Pagar.me recusou: ${message}`);
    }
  }

  async generateKyc() {
    const recipient = await this.requireRemote();
    const link = await this.client.createKycLink(recipient.pagarmeRecipientId!).catch((error) => {
      // O link só existe quando o Pagar.me está pedindo documentos; antes disso ele avisa por e-mail
      if (error instanceof PagarmeError && error.status === 404) {
        throw new BadRequestException(
          `O Pagar.me ainda não liberou o link. Normalmente ele manda um e-mail para ${recipient.email} pedindo um documento com foto e uma selfie (confira também o spam). Depois de enviar, clique em "Atualizar status".`,
        );
      }
      throw error;
    });
    await this.prisma.paymentRecipient.update({
      where: { id: recipient.id },
      data: {
        kycUrl: link.url,
        kycQrCode: link.base64_qrcode ?? null,
        kycExpiresAt: link.expires_at ? new Date(link.expires_at) : null,
      },
    });
    return this.adminView();
  }

  async refreshStatus() {
    const recipient = await this.requireRemote();
    await this.applyRemote(await this.client.getRecipient(recipient.pagarmeRecipientId!));
    return this.adminView();
  }

  /**
   * Conferência automática (chamada a cada 2 min pela conciliação): reconsulta o recebedor no Pagar.me,
   * em análise a cada 10 min e liberado a cada 6 h. Só leitura na API.
   */
  async reconcile(now = Date.now()) {
    if (!pagarmeConfig.apiReady) return;
    const recipient = await this.current();
    if (!recipient?.pagarmeRecipientId) return;
    const wait = recipient.status === 'active' ? ACTIVE_CHECK_MS : PENDING_CHECK_MS;
    if (now - this.lastCheck < wait) return;
    this.lastCheck = now;
    try {
      await this.applyRemote(await this.client.getRecipient(recipient.pagarmeRecipientId));
    } catch (error) {
      this.logger.warn(`Status do recebedor não conferido: ${(error as Error).message}`);
    }
  }

  /** Atualiza status a partir do recebedor reconsultado na API (botão, conferência automática e webhook recipient.*) */
  async applyRemote(remote: PagarmeRecipient) {
    await this.prisma.paymentRecipient.updateMany({
      where: { pagarmeRecipientId: remote.id },
      data: { status: remote.status, kycStatus: remote.kyc_details?.status ?? null },
    });
  }

  private async requireRemote() {
    if (!pagarmeConfig.apiReady) throw new ServiceUnavailableException('Configure a chave do Pagar.me no servidor.');
    const recipient = await this.current();
    if (!recipient?.pagarmeRecipientId) throw new BadRequestException('Cadastre o recebedor primeiro.');
    return recipient;
  }

  private toDto(r: PaymentRecipient) {
    let partner: Omit<StoredPartner, 'cpf'> & { cpfMasked: string } | null = null;
    if (r.partnerEncrypted) {
      const p = JSON.parse(decryptSensitiveData(r.partnerEncrypted)) as StoredPartner;
      partner = { name: p.name, email: p.email, birthdate: p.birthdate, incomeCents: p.incomeCents, occupation: p.occupation, cpfMasked: mask(p.cpf.slice(-4)) };
    }
    const kycExpired = r.kycExpiresAt ? r.kycExpiresAt.getTime() < Date.now() : true;
    return {
      id: r.id,
      type: r.type,
      name: r.name,
      tradingName: r.tradingName,
      email: r.email,
      documentMasked: mask(r.documentLast4),
      phone: r.phone,
      birthOrFoundingDate: r.birthOrFoundingDate,
      incomeCents: r.incomeCents,
      professionalOccupation: r.professionalOccupation,
      street: r.street,
      streetNumber: r.streetNumber,
      complement: r.complement,
      neighborhood: r.neighborhood,
      city: r.city,
      state: r.state,
      zipCode: r.zipCode,
      partner,
      bankHolderName: r.bankHolderName,
      bankCode: r.bankCode,
      branchNumber: r.branchNumber,
      branchCheckDigit: r.branchCheckDigit,
      accountMasked: mask(r.accountLast4),
      accountCheckDigit: r.accountCheckDigit,
      accountType: r.accountType,
      pagarmeRecipientId: r.pagarmeRecipientId,
      status: r.status,
      statusLabel: r.status ? STATUS_LABELS[r.status] ?? r.status : 'Não enviado',
      kycStatus: r.kycStatus,
      kyc: r.kycUrl && !kycExpired ? { url: r.kycUrl, qrCode: r.kycQrCode, expiresAt: r.kycExpiresAt } : null,
      kycExpired: Boolean(r.kycUrl) && kycExpired,
      lastError: r.lastError,
    };
  }

  private phonePayload(phone: string) {
    return { ddd: phone.slice(0, 2), number: phone.slice(2), type: 'mobile' };
  }

  private addressPayload(r: PaymentRecipient) {
    return {
      street: r.street,
      complementary: r.complement || 'Sem complemento',
      street_number: r.streetNumber,
      neighborhood: r.neighborhood,
      city: r.city,
      state: r.state,
      zip_code: r.zipCode,
      reference_point: 'Não informado',
    };
  }

  private bankAccountPayload(r: PaymentRecipient, accountNumber: string, document: string) {
    return {
      holder_name: r.bankHolderName.slice(0, HOLDER_NAME_MAX).trim(),
      holder_type: r.type === 'corporation' ? 'company' : 'individual',
      holder_document: document,
      bank: r.bankCode,
      branch_number: r.branchNumber,
      ...(r.branchCheckDigit ? { branch_check_digit: r.branchCheckDigit } : {}),
      account_number: accountNumber,
      account_check_digit: r.accountCheckDigit,
      type: r.accountType,
    };
  }

  private recipientPayload(r: PaymentRecipient, input: PaymentRecipientInput) {
    const phone = this.phonePayload(r.phone);
    const address = this.addressPayload(r);
    const registerInformation =
      r.type === 'individual'
        ? {
            type: 'individual',
            name: r.name,
            email: r.email,
            document: input.document,
            birthdate: toBrDate(r.birthOrFoundingDate),
            monthly_income: r.incomeCents,
            professional_occupation: r.professionalOccupation,
            phone_numbers: [phone],
            address,
          }
        : {
            type: 'corporation',
            // Na API, company_name é o nome fantasia e trading_name a razão social
            company_name: r.tradingName,
            trading_name: r.name,
            email: r.email,
            document: input.document,
            annual_revenue: r.incomeCents,
            founding_date: r.birthOrFoundingDate,
            main_address: address,
            phone_numbers: [phone],
            managing_partners: input.partner
              ? [
                  {
                    type: 'individual',
                    name: input.partner.name,
                    email: input.partner.email,
                    document: input.partner.cpf,
                    birthdate: toBrDate(input.partner.birthdate),
                    monthly_income: input.partner.incomeCents,
                    professional_occupation: input.partner.occupation,
                    self_declared_legal_representative: true,
                    address,
                    phone_numbers: [phone],
                  },
                ]
              : [],
          };

    return {
      code: r.id,
      register_information: registerInformation,
      default_bank_account: this.bankAccountPayload(r, input.accountNumber, input.document),
      transfer_settings: { transfer_enabled: true, transfer_interval: 'Daily', transfer_day: 0 },
      automatic_anticipation_settings: { enabled: false },
      metadata: { source: pagarmeConfig.sourceTag },
    };
  }
}
