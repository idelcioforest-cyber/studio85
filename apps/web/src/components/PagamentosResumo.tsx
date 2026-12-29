import { Info } from 'lucide-react';
import { formatPrice, storeSplitText } from '../lib/format';

interface AreaTotals {
  count: number;
  netCents: number;
  washerCents: number;
}

export interface OnlineSummary {
  soldCents: number;
  refundedCents: number;
  netCents: number;
  platformCents: number;
  customerFeesCents: number;
  pixFeesCents: number;
  chargebacksCents: number;
  washerCents: number;
  areas: { wash: AreaTotals; store: AreaTotals };
  platformAccount: { count: number; netCents: number; toTransferCents: number };
  pending: { count: number; cents: number };
  chargebacks: { count: number; cents: number };
  rates: {
    commissionPercent: number;
    /** Comissão nas vendas da conveniência (hoje nenhuma) */
    storeCommissionPercent: number;
    pixCostPercent: number;
    cardPercents: number[];
    maxInstallments: number;
    onPlatformAccountNow: boolean;
  };
}

export const formatPercent = (value: number) => `${value.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;
const minus = (cents: number) => (cents > 0 ? `− ${formatPrice(cents)}` : formatPrice(0));
const payments = (n: number) => `${n} pagamento${n === 1 ? '' : 's'}`;

/**
 * Resumo do dono: o que entrou pelo app (só Studio 85), a conta até a parte dele e os custos de hoje.
 * A conta do Pagar.me é compartilhada com outros sistemas, que nunca aparecem aqui.
 */
export function PagamentosResumo({ data }: { data: OnlineSummary }) {
  const r = data.rates;
  // A conveniência tem a comissão dela (hoje nenhuma): quando difere da lavagem, o painel diz qual vale onde
  const storeDiffers = r.storeCommissionPercent !== r.commissionPercent;
  const washOnly = storeDiffers ? ' na lavagem' : '';
  const storeHint = !storeDiffers ? '' : r.storeCommissionPercent > 0 ? ` · conveniência ${formatPercent(r.storeCommissionPercent)}` : ' · conveniência sem comissão';
  const lines = [
    { label: 'Vendido online', hint: 'Pix e cartão pagos pelo app', value: formatPrice(data.soldCents) },
    { label: 'Estornado', hint: 'devolvido aos clientes', value: minus(data.refundedCents) },
    { label: `Comissão da plataforma (${formatPercent(r.commissionPercent)}${washOnly})`, hint: `sobre o que ficou pago${storeHint}`, value: minus(data.platformCents) },
    { label: 'Taxa do cartão', hint: 'paga pelo cliente: o app soma ao preço no cartão', value: minus(data.customerFeesCents) },
    { label: `Taxa do Pix (${formatPercent(r.pixCostPercent)})`, hint: 'cobrada pelo Pagar.me; o cliente não paga taxa no Pix', value: minus(data.pixFeesCents) },
    ...(data.chargebacksCents > 0
      ? [{ label: 'Contestado no cartão (chargeback)', hint: 'o banco devolveu ao cliente', value: minus(data.chargebacksCents) }]
      : []),
  ];
  const costs = [
    {
      name: 'Comissão da plataforma',
      amount: `${formatPercent(r.commissionPercent)} do valor pago no app${washOnly}`,
      payer: 'Você',
      note: storeDiffers ? `Sai da sua parte. ${storeSplitText(r.storeCommissionPercent)}` : 'Sai da sua parte.',
    },
    {
      name: 'Taxa do Pix (Pagar.me)',
      amount: `${formatPercent(r.pixCostPercent)} de cada Pix`,
      payer: 'Você',
      note: 'O cliente paga o preço normal. Se o Pix for estornado, o Pagar.me não devolve a taxa.',
    },
    // Taxa do cartão sem valor no servidor não vira linha de "0%"
    ...r.cardPercents.flatMap((pct, i) => (pct > 0 ? [{ pct, i }] : [])).map(({ pct, i }) => ({
      name: i === 0 ? 'Taxa do cartão à vista' : `Taxa do cartão em ${i + 1}x`,
      amount: formatPercent(pct),
      payer: 'Cliente',
      note: i + 1 > r.maxInstallments ? 'Não oferecido hoje: o parcelamento está limitado em Configurações.' : 'O app soma a taxa ao preço no cartão.',
    })),
    { name: 'Contestação no cartão (chargeback)', amount: 'O valor contestado', payer: 'Você', note: 'Quando o cliente contesta a compra com o banco.' },
  ];
  const showTransfer = r.onPlatformAccountNow || data.platformAccount.count > 0;

  return (
    <div className="space-y-4">
      <p className="flex items-start gap-2 text-sm text-ink-muted">
        <Info className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
        Aqui entram só os pagamentos do Studio 85 pelo app (lavagem e conveniência). Outros sistemas que usam a mesma conta do Pagar.me não aparecem.
      </p>

      {showTransfer && (
        <section aria-labelledby="pay-transfer" className="rounded-xl border border-warning/30 bg-warning/10 p-4">
          <h2 id="pay-transfer" className="text-sm font-bold text-ink">
            A repassar para você: <span className="tabular-nums">{formatPrice(data.platformAccount.toTransferCents)}</span>
          </h2>
          <p className="mt-1 text-sm text-ink">
            {data.platformAccount.count > 0
              ? `${payments(data.platformAccount.count)} deste período (${formatPrice(data.platformAccount.netCents)}) caíram na conta da plataforma, que repassa a sua parte já sem a comissão e as taxas.`
              : 'Enquanto o seu recebedor não estiver liberado, o dinheiro do app cai na conta da plataforma, que repassa a sua parte já sem a comissão e as taxas.'}
            {r.onPlatformAccountNow &&
              ' Com o recebedor liberado em Configurações → Recebimento dos pagamentos online, o dinheiro passa a cair direto na sua conta.'}
          </p>
        </section>
      )}

      <section aria-labelledby="pay-account" className="card p-4 sm:p-5">
        <h2 id="pay-account" className="text-sm font-bold text-ink">
          A conta do período
        </h2>
        <dl className="mt-2 divide-y divide-line">
          {lines.map((l) => (
            <div key={l.label} className="flex items-baseline justify-between gap-4 py-2">
              <dt className="min-w-0 text-sm text-ink">
                {l.label}
                <span className="block text-xs text-ink-muted">{l.hint}</span>
              </dt>
              <dd className="whitespace-nowrap text-sm font-semibold tabular-nums text-ink">{l.value}</dd>
            </div>
          ))}
          <div className="flex items-baseline justify-between gap-4 pt-3">
            <dt className="text-base font-bold text-ink">Para você</dt>
            <dd className="whitespace-nowrap text-2xl font-extrabold tabular-nums text-ink">{formatPrice(data.washerCents)}</dd>
          </div>
        </dl>
        <p className="mt-3 text-xs text-ink-muted">Conta feita com as taxas de hoje. O valor exato de cada pagamento aparece no extrato do Pagar.me.</p>
      </section>

      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {(
          [
            ['Lavagem', data.areas.wash],
            ['Conveniência', data.areas.store],
          ] as const
        ).map(([label, area]) => (
          <div key={label} className="card p-4">
            <dt className="text-xs font-semibold uppercase tracking-wider text-ink-muted">{label}</dt>
            <dd className="mt-1">
              <span className="block text-lg font-extrabold tabular-nums text-ink">{formatPrice(area.netCents)}</span>
              <span className="block text-xs text-ink-muted">
                {payments(area.count)} · para você {formatPrice(area.washerCents)}
              </span>
            </dd>
          </div>
        ))}
        <div className="card p-4">
          <dt className="text-xs font-semibold uppercase tracking-wider text-ink-muted">Aguardando pagamento</dt>
          <dd className="mt-1">
            <span className="block text-lg font-extrabold tabular-nums text-ink">{formatPrice(data.pending.cents)}</span>
            <span className="block text-xs text-ink-muted">{payments(data.pending.count)}</span>
          </dd>
        </div>
        <div className="card p-4">
          <dt className="text-xs font-semibold uppercase tracking-wider text-ink-muted">Chargebacks</dt>
          <dd className="mt-1">
            <span className="block text-lg font-extrabold tabular-nums text-ink">{formatPrice(data.chargebacks.cents)}</span>
            <span className="block text-xs text-ink-muted">{payments(data.chargebacks.count)}</span>
          </dd>
        </div>
      </dl>

      <section aria-labelledby="pay-costs" className="card overflow-hidden">
        <h2 id="pay-costs" className="border-b border-line px-4 py-3 text-sm font-bold text-ink">
          Custos de hoje
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">Custos do pagamento online e quem paga cada um</caption>
            <thead className="bg-subtle text-left text-xs uppercase tracking-wider text-ink-muted">
              <tr>
                <th scope="col" className="px-4 py-2 font-semibold">Custo</th>
                <th scope="col" className="px-4 py-2 font-semibold">Quanto</th>
                <th scope="col" className="px-4 py-2 font-semibold">Quem paga</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {costs.map((c) => (
                <tr key={c.name} className="align-top">
                  <th scope="row" className="px-4 py-3 text-left font-semibold text-ink">
                    {c.name}
                    <span className="block text-xs font-normal text-ink-muted">{c.note}</span>
                  </th>
                  <td className="px-4 py-3 text-ink">{c.amount}</td>
                  <td className="px-4 py-3 font-semibold text-ink">{c.payer}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
