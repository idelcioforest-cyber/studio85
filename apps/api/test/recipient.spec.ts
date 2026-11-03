import { BadRequestException } from '@nestjs/common';
import { PaymentRecipientSchema } from '@autowash/shared';
import { PrismaService } from '../src/prisma/prisma.service';
import { PagarmeClient, PagarmeError, PagarmeRecipient } from '../src/modules/pagarme/pagarme.client';
import { PagarmeRecipientService } from '../src/modules/pagarme/pagarme-recipient.service';
import { pagarmeConfig } from '../src/modules/pagarme/pagarme.config';

/**
 * Cadastro do recebedor do lava-jato: a comissão é só da plataforma (5% por padrão), o envio segue o
 * que já funciona na conta (titular com até 29 letras, banco com 3 dígitos) e a situação é conferida sozinha.
 */
class FakeRecipients {
  created: Record<string, unknown>[] = [];
  remoteStatus = 'registration';
  kycReady = false;
  gets = 0;
  async createRecipient(body: Record<string, unknown>): Promise<PagarmeRecipient> {
    this.created.push(body);
    return { id: 're_novo_teste', status: 'registration', kyc_details: { status: 'pending' } };
  }
  async getRecipient(id: string): Promise<PagarmeRecipient> {
    this.gets++;
    return { id, status: this.remoteStatus, kyc_details: { status: this.remoteStatus === 'active' ? 'approved' : 'pending' } };
  }
  async createKycLink() {
    if (!this.kycReady) throw new PagarmeError('Not Found', 404);
    return { url: 'https://kyc.pagar.me/teste', base64_qrcode: null, expires_at: new Date(Date.now() + 3600_000).toISOString() };
  }
  async updateRecipientBankAccount() {
    return {};
  }
}

describe('Recebedor do lava-jato no Pagar.me', () => {
  const prisma = new PrismaService();
  const fake = new FakeRecipients();
  const recipients = new PagarmeRecipientService(prisma, fake as unknown as PagarmeClient);
  const email = `recebedor.${Date.now()}@studio85.test`;
  const env = { ...process.env };
  const input = PaymentRecipientSchema.parse({
    type: 'individual',
    name: 'Dono do Lava Jato Teste',
    email,
    document: '529.982.247-25',
    phone: '(51) 99999-0000',
    birthOrFoundingDate: '1985-04-12',
    incomeCents: 800000,
    professionalOccupation: 'Empresário',
    street: 'R. Amapá',
    streetNumber: '16',
    neighborhood: 'Cavalhada',
    city: 'Porto Alegre',
    state: 'rs',
    zipCode: '91740-460',
    bankHolderName: 'Dono do Lava Jato Teste da Silva Sauro',
    bankCode: '77',
    branchNumber: '0001',
    accountNumber: '12345678',
    accountCheckDigit: '9',
    accountType: 'checking',
    // Tentativa de mudar a comissão pelo formulário: o schema descarta
    feePercent: 0,
  });

  beforeAll(() => {
    Object.assign(process.env, { PAGARME_SECRET_KEY: 'sk_test_fake' });
    delete process.env.PAGARME_PLATFORM_FEE_PERCENT;
    // Outros testes usam recebedores no mesmo banco: este enxerga só o próprio
    jest.spyOn(recipients, 'current').mockImplementation(() => prisma.paymentRecipient.findFirst({ where: { email } }));
  });

  afterAll(async () => {
    await prisma.paymentRecipient.deleteMany({ where: { email } });
    await prisma.$disconnect();
    process.env = env;
  });

  it('1. Comissão de 5% da plataforma; o formulário do lava-jato não consegue mudar', () => {
    expect(pagarmeConfig.platformFeePercent).toBe(5);
    expect(input).not.toHaveProperty('feePercent');
    expect(recipients.feePercentFor({ feePercent: 0 } as never)).toBe(5);
    expect(input.bankCode).toBe('077');
  });

  it('2. Primeiro envio: cria o recebedor com titular de até 29 letras; sem link ainda, orienta pelo e-mail', async () => {
    const result = await recipients.save(input);
    const body = fake.created.at(-1) as { default_bank_account: { holder_name: string; bank: string }; metadata: Record<string, string> };
    expect(body.default_bank_account.holder_name).toBe('Dono do Lava Jato Teste da Si');
    expect(body.default_bank_account.holder_name.length).toBeLessThanOrEqual(29);
    expect(body.default_bank_account.bank).toBe('077');
    expect(body.metadata).toEqual({ source: 'studio85' });
    expect(result.message).toContain(`e-mail para ${email}`);
    expect(result.platformFeePercent).toBe(5);
    expect(result.recipient).not.toHaveProperty('feePercent');

    await expect(recipients.generateKyc()).rejects.toThrow(BadRequestException);
    await expect(recipients.generateKyc()).rejects.toThrow(/ainda não liberou o link/);
    fake.kycReady = true;
    expect((await recipients.generateKyc()).recipient?.kyc?.url).toBe('https://kyc.pagar.me/teste');
  });

  it('3. Situação conferida sozinha: em análise a cada 10 min, liberado a cada 6 h', async () => {
    const t0 = Date.now();
    fake.gets = 0;
    await recipients.reconcile(t0);
    expect(fake.gets).toBe(1);
    await recipients.reconcile(t0 + 5 * 60_000);
    expect(fake.gets).toBe(1);

    fake.remoteStatus = 'active';
    await recipients.reconcile(t0 + 11 * 60_000);
    expect(fake.gets).toBe(2);
    expect((await prisma.paymentRecipient.findFirst({ where: { email } }))?.status).toBe('active');
    expect(await recipients.isActive()).toBe(false); // ainda falta a chave pública e o recebedor da plataforma no teste

    await recipients.reconcile(t0 + 60 * 60_000);
    expect(fake.gets).toBe(2);
    await recipients.reconcile(t0 + 11 * 60_000 + 6 * 60 * 60_000 + 1);
    expect(fake.gets).toBe(3);
  });
});
