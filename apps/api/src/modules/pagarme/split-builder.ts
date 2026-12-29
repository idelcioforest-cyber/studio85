export interface SplitRule {
  type: 'percentage';
  amount: number;
  recipient_id: string;
  options: { liable: boolean; charge_processing_fee: boolean; charge_remainder_fee: boolean };
}

/**
 * Regras de split, sempre em percentual somando 100:
 * a estética automotiva paga todas as taxas, os centavos de arredondamento e responde por chargeback e estorno;
 * a plataforma fica só com a comissão limpa.
 */
export function buildSplit(washerRecipientId: string, platformRecipientId: string, platformFeePercent: number): SplitRule[] {
  if (!Number.isInteger(platformFeePercent) || platformFeePercent < 0 || platformFeePercent > 100) {
    throw new Error(`Comissão da plataforma inválida: ${platformFeePercent}. Use um inteiro de 0 a 100.`);
  }
  if (!washerRecipientId) throw new Error('Recebedor da estética automotiva não cadastrado.');

  const washer: SplitRule = {
    type: 'percentage',
    amount: 100 - platformFeePercent,
    recipient_id: washerRecipientId,
    options: { liable: true, charge_processing_fee: true, charge_remainder_fee: true },
  };
  if (platformFeePercent === 0) return [{ ...washer, amount: 100 }];
  if (!platformRecipientId) throw new Error('PAGARME_PLATFORM_RECIPIENT_ID não configurado.');

  return [
    washer,
    {
      type: 'percentage',
      amount: platformFeePercent,
      recipient_id: platformRecipientId,
      options: { liable: false, charge_processing_fee: false, charge_remainder_fee: false },
    },
  ];
}

/** Parte da taxa repassada ao cliente que continua no valor pago (o estorno devolve a taxa na mesma proporção) */
export function customerFeeKept(p: { amountCents: number; refundedCents: number; customerFeeCents: number }): number {
  if (!p.customerFeeCents || p.amountCents <= 0) return 0;
  return Math.round((p.customerFeeCents * (p.amountCents - p.refundedCents)) / p.amountCents);
}

/** Parte da plataforma em centavos (o arredondamento fica com a estética automotiva) */
export function platformShareCents(amountCents: number, platformFeePercent: number): number {
  return Math.floor((amountCents * platformFeePercent) / 100);
}

/** Gravado no pagamento do modo temporário: caiu inteiro na conta da plataforma, sem divisão no Pagar.me */
export const ON_PLATFORM_ACCOUNT_PERCENT = 100;

export interface ShareRates {
  /** Comissão combinada da plataforma na lavagem, em % */
  commissionPercent: number;
  /** Comissão combinada nas vendas da conveniência, em % (hoje nenhuma) */
  storeCommissionPercent: number;
  /** Taxa do Pix no contrato com o Pagar.me, em % (sai da estética automotiva) */
  pixCostPercent: number;
}

export interface PaymentShares {
  netCents: number;
  commissionPercent: number;
  commissionCents: number;
  /** Taxa do cartão paga pelo cliente: o Pagar.me desconta, não chega à estética automotiva */
  customerFeeCents: number;
  /** Taxa do Pix (estimada com a taxa do contrato): o Pagar.me não devolve no estorno */
  pixFeeCents: number;
  /** Contestação no cartão (chargeback): o banco tomou de volta o que ficou pago; sai da estética automotiva */
  chargebackCents: number;
  /** O que sobra para a estética automotiva */
  washerCents: number;
  /** Caiu inteiro na conta da plataforma (modo temporário): a parte da estética automotiva é repassada */
  onPlatformAccount: boolean;
}

/**
 * Como um pagamento recebido se divide hoje. Todo custo e risco fica com a estética automotiva:
 * ela paga a taxa do Pix e o arredondamento; a plataforma fica só com a comissão sobre o que ficou pago.
 * No modo temporário a comissão continua a combinada (não os 100% gravados) e o resto é repassado.
 * `store`: venda da conveniência, que tem a comissão dela (hoje nenhuma).
 */
export function paymentShares(
  p: { status?: string; method: string; amountCents: number; refundedCents: number; platformFeePercent: number | null; customerFeeCents: number; store?: boolean },
  rates: ShareRates,
): PaymentShares {
  const netCents = p.amountCents - p.refundedCents;
  const onPlatformAccount = p.platformFeePercent === ON_PLATFORM_ACCOUNT_PERCENT;
  const agreedPercent = p.store ? rates.storeCommissionPercent : rates.commissionPercent;
  // Com divisão no Pagar.me vale o percentual gravado: foi o que o Pagar.me separou de fato
  const commissionPercent = onPlatformAccount ? agreedPercent : (p.platformFeePercent ?? 0);
  const commissionCents = platformShareCents(netCents, commissionPercent);
  const customerFeeCents = customerFeeKept(p);
  const pixBp = Math.round(rates.pixCostPercent * 100);
  const pixFeeCents = p.method === 'PIX' && p.amountCents > 0 ? Math.round((p.amountCents * pixBp) / 10_000) : 0;
  const chargebackCents = p.status === 'DISPUTED' ? netCents : 0;
  return {
    netCents,
    commissionPercent,
    commissionCents,
    customerFeeCents,
    pixFeeCents,
    chargebackCents,
    washerCents: netCents - commissionCents - customerFeeCents - pixFeeCents - chargebackCents,
    onPlatformAccount,
  };
}
