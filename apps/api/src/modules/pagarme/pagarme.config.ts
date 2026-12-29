import { OnlineFeeRates, normalizeOnlineFees } from '@autowash/shared';

/**
 * Configuração do Pagar.me lida do ambiente a cada uso. Só a chave pública (pk_) vai para o navegador.
 * A conta é compartilhada com outros sistemas: tudo que este cria leva metadata.source = PAGARME_SOURCE_TAG.
 */
export const pagarmeConfig = {
  get baseUrl(): string {
    return (process.env.PAGARME_BASE_URL || 'https://api.pagar.me/core/v5').replace(/\/+$/, '');
  },
  get secretKey(): string {
    return process.env.PAGARME_SECRET_KEY || '';
  },
  get publicKey(): string {
    return process.env.PAGARME_PUBLIC_KEY || '';
  },
  /** Recebedor da plataforma (comissão) */
  get platformRecipientId(): string {
    return process.env.PAGARME_PLATFORM_RECIPIENT_ID || '';
  },
  /** Comissão da plataforma na lavagem: 5% (o restante, 95%, é do lava-jato, que paga as taxas e responde pelo risco) */
  get platformFeePercent(): number {
    const value = Number(process.env.PAGARME_PLATFORM_FEE_PERCENT ?? 5);
    return Number.isInteger(value) && value >= 0 && value <= 100 ? value : 5;
  },
  /** Comissão da plataforma nas vendas da conveniência: hoje nenhuma (a plataforma acerta com o dono à parte) */
  get storeFeePercent(): number {
    const value = Number(process.env.PAGARME_STORE_FEE_PERCENT || 0);
    return Number.isInteger(value) && value >= 0 && value <= 100 ? value : 0;
  },
  get sourceTag(): string {
    return process.env.PAGARME_SOURCE_TAG || 'studio85';
  },
  get webhookUser(): string {
    return process.env.PAGARME_WEBHOOK_USER || '';
  },
  get webhookPass(): string {
    return process.env.PAGARME_WEBHOOK_PASS || '';
  },
  /**
   * Temporário: enquanto o lava-jato não tem recebedor liberado, o pagamento online cai inteiro
   * na conta da plataforma, sem divisão. Com o recebedor liberado, a divisão volta sozinha.
   */
  get fallbackToPlatform(): boolean {
    return process.env.PAGARME_FALLBACK_TO_PLATFORM === 'true';
  },
  /**
   * Taxas do cartão no contrato com o Pagar.me, repassadas ao cliente. São da plataforma, não do lava-jato.
   * PAGARME_FEE_CARD_PERCENTS: percentual por número de parcelas, em ordem (1x, 2x...), ex.: "3.89,4.18".
   * Só as parcelas listadas podem ser oferecidas. No Pix o cliente não paga taxa.
   */
  get feeRates(): OnlineFeeRates {
    const percents = (process.env.PAGARME_FEE_CARD_PERCENTS || '').split(',').map((v) => v.trim()).filter(Boolean).map(Number);
    const firstInvalid = percents.findIndex((v) => !Number.isFinite(v) || v < 0 || v > 30);
    const known = firstInvalid === -1 ? percents : percents.slice(0, firstInvalid);
    return normalizeOnlineFees({ cardPercentBp: known.map((v) => Math.round(v * 100)) });
  },
  /**
   * Taxa do Pix no contrato com o Pagar.me, em %. O cliente não paga: sai da parte da estética automotiva.
   * 1,19% sem valor fixo, conferido em 863 Pix recebidos na conta (29/12/2026). Só entra nas contas do painel.
   */
  get pixCostPercent(): number {
    const value = Number(process.env.PAGARME_PIX_COST_PERCENT || '1.19');
    return Number.isFinite(value) && value >= 0 && value <= 10 ? value : 1.19;
  },
  /** Comissões e taxa do Pix das contas do painel (paymentShares) */
  get shareRates(): { commissionPercent: number; storeCommissionPercent: number; pixCostPercent: number } {
    return { commissionPercent: this.platformFeePercent, storeCommissionPercent: this.storeFeePercent, pixCostPercent: this.pixCostPercent };
  },
  /** Basta a chave secreta para cadastrar e consultar o recebedor do lava-jato */
  get apiReady(): boolean {
    return Boolean(this.secretKey);
  },
  /** Checkout: também precisa da chave pública e do recebedor da plataforma (split) */
  get configured(): boolean {
    return Boolean(this.secretKey && this.publicKey && this.platformRecipientId);
  },
};
