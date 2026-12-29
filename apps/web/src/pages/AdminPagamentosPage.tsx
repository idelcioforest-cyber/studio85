import { useState } from 'react';
import { FinanceNav } from '../components/FinanceNav';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, RotateCcw } from 'lucide-react';
import { Modal } from '../components/Modal';
import { Alert, RecipientBanner, useRecipientState } from '../components/RecipientSettings';
import { OnlineSummary, PagamentosResumo } from '../components/PagamentosResumo';
import { api } from '../lib/api';
import { centsToInput, formatDateTime, formatPlate, formatPrice, parsePriceInput, todayISO } from '../lib/format';

interface OnlinePaymentRow {
  id: string;
  status: string;
  method: 'PIX' | 'CREDIT_CARD';
  amountCents: number;
  refundedCents: number;
  platformFeePercent: number;
  platformCents: number;
  pixFeeCents: number;
  washerCents: number;
  onPlatformAccount: boolean;
  customerFeeCents: number;
  installments: number;
  isSubscription: boolean;
  area: 'WASH' | 'STORE' | null;
  storeOrder: { code: string; customerName: string; fulfillment: 'DELIVERY' | 'PICKUP' | 'COUNTER' } | null;
  paidAt: string | null;
  createdAt: string;
  failureReason: string | null;
  card: { brand: string | null; last4: string } | null;
  appointment: { code: string; customerName: string; vehicleLabel: string; vehiclePlate: string | null; startsAt: string } | null;
}

interface WebhookEvent {
  id: string;
  eventId: string;
  type: string;
  resourceId: string | null;
  attempts: number;
  processedAt: string | null;
  error: string | null;
  createdAt: string;
}

const statusText: Record<string, { label: string; tone: string }> = {
  PENDING: { label: 'Aguardando', tone: 'border-warning/30 bg-warning/10 text-warning' },
  PAID: { label: 'Pago', tone: 'border-success/30 bg-success/10 text-success' },
  PARTIALLY_REFUNDED: { label: 'Estorno parcial', tone: 'border-info/30 bg-info/10 text-info' },
  REFUNDED: { label: 'Estornado', tone: 'border-line-strong bg-subtle text-ink-muted' },
  FAILED: { label: 'Recusado', tone: 'border-danger/30 bg-danger/10 text-danger' },
  EXPIRED: { label: 'Pix expirado', tone: 'border-line-strong bg-subtle text-ink-muted' },
  DISPUTED: { label: 'Chargeback', tone: 'border-danger/30 bg-danger/10 text-danger' },
};

const FULFILLMENT_LABELS = { DELIVERY: 'entrega', PICKUP: 'retirada', COUNTER: 'balcão' } as const;

const firstOfMonth = () => `${todayISO().slice(0, 8)}01`;

// Avisos do Pagar.me em português simples (o código técnico fica só para o suporte)
const EVENT_LABELS: Record<string, string> = {
  'order.created': 'Pedido de pagamento criado',
  'order.paid': 'Pedido pago',
  'order.payment_failed': 'Pagamento do pedido recusado',
  'order.canceled': 'Pedido cancelado',
  'order.closed': 'Pedido encerrado',
  'order.updated': 'Pedido atualizado',
  'charge.created': 'Cobrança criada',
  'charge.pending': 'Aguardando o cliente pagar',
  'charge.processing': 'Pagamento em análise',
  'charge.paid': 'Pagamento confirmado',
  'charge.payment_failed': 'Pagamento recusado',
  'charge.refunded': 'Pagamento devolvido ao cliente',
  'charge.partial_canceled': 'Parte do pagamento devolvida',
  'charge.canceled': 'Cobrança cancelada',
  'charge.overpaid': 'Cliente pagou a mais',
  'charge.underpaid': 'Cliente pagou a menos',
  'charge.chargedback': 'Contestação do cliente no cartão (chargeback)',
  'charge.antifraud_approved': 'Antifraude aprovou o pagamento',
  'charge.antifraud_reproved': 'Antifraude recusou o pagamento',
  'charge.antifraud_manual': 'Pagamento em análise manual do antifraude',
  'charge.antifraud_pending': 'Antifraude analisando o pagamento',
  'charge.updated': 'Cobrança atualizada',
  'chargeback.created': 'Contestação do cliente no cartão (chargeback)',
  'chargeback.updated': 'Contestação atualizada',
  'subscription.created': 'Assinatura criada',
  'subscription.updated': 'Assinatura atualizada',
  'subscription.canceled': 'Assinatura cancelada',
  'invoice.created': 'Mensalidade gerada',
  'invoice.paid': 'Mensalidade paga',
  'invoice.payment_failed': 'Mensalidade recusada no cartão',
  'invoice.canceled': 'Mensalidade cancelada',
  'invoice.updated': 'Mensalidade atualizada',
  'recipient.created': 'Recebedor cadastrado',
  'recipient.updated': 'Recebedor atualizado',
  'recipient.status_changed': 'Situação do recebedor mudou',
};
const eventLabel = (type: string) => EVENT_LABELS[type] ?? `Aviso do Pagar.me (${type})`;

export default function AdminPagamentosPage() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'summary' | 'payments' | 'events'>('summary');
  const [from, setFrom] = useState(firstOfMonth());
  const [to, setTo] = useState(todayISO());
  const [notice, setNotice] = useState<string | null>(null);
  const [refunding, setRefunding] = useState<OnlinePaymentRow | null>(null);

  // O cadastro de quem recebe fica em Configurações; aqui só o aviso da situação
  const { query: recipientQuery, refresh } = useRecipientState();
  // Pagamentos confirmados pelo webhook aparecem sozinhos enquanto a tela está aberta
  const summary = useQuery({
    queryKey: ['admin', 'payments', 'summary', from, to],
    queryFn: () => api<OnlineSummary>(`/admin/payments/summary?from=${from}&to=${to}`),
    refetchInterval: 20_000,
  });
  const list = useQuery({
    queryKey: ['admin', 'payments', 'list', from, to],
    queryFn: () => api<OnlinePaymentRow[]>(`/admin/payments?from=${from}&to=${to}`),
    enabled: tab === 'payments',
    refetchInterval: 20_000,
  });
  const events = useQuery({
    queryKey: ['admin', 'payments', 'events'],
    queryFn: () => api<WebhookEvent[]>('/admin/payments/webhook-events'),
    enabled: tab === 'events',
    refetchInterval: 20_000,
  });

  const reprocess = useMutation({
    mutationFn: (id: string) => api(`/admin/payments/webhook-events/${id}/reprocess`, { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin', 'payments'] }),
  });


  return (
    <div className="animate-fadeIn mx-auto max-w-5xl space-y-6">
      <FinanceNav />
      <header>
        <div>
          <p className="eyebrow">Financeiro</p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">Pagamentos online</h1>
          <p className="mt-1 text-sm text-ink-muted">Pix e cartão pelo app, via Pagar.me: lavagem e conveniência, com a comissão e as taxas separadas.</p>
        </div>
      </header>

      <RecipientBanner state={recipientQuery.data} onRefresh={() => refresh.mutate()} refreshing={refresh.isPending} />
      {refresh.error && <Alert tone="danger">{refresh.error.message}</Alert>}
      {notice && <Alert tone="success">{notice}</Alert>}

      <div className="flex gap-1 overflow-x-auto rounded-xl bg-subtle p-1" role="tablist" aria-label="Seções de pagamentos">
        {(
          [
            ['summary', 'Resumo'],
            ['payments', 'Pagamentos'],
            ['events', 'Avisos do Pagar.me'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`flex-1 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-semibold transition ${
              tab === key ? 'bg-surface text-ink shadow-sm' : 'text-ink-muted hover:text-ink'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {(tab === 'summary' || tab === 'payments') && (
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="pay-from" className="label">De</label>
            <input id="pay-from" type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} className="field" />
          </div>
          <div>
            <label htmlFor="pay-to" className="label">Até</label>
            <input id="pay-to" type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} className="field" />
          </div>
        </div>
      )}

      {tab === 'summary' &&
        (summary.data ? (
          <PagamentosResumo data={summary.data} />
        ) : summary.isError ? (
          <Alert tone="danger">Não foi possível carregar o resumo. Tente de novo em instantes.</Alert>
        ) : (
          <p className="py-10 text-center text-sm text-ink-muted">Carregando…</p>
        ))}

      {tab === 'payments' &&
        (list.isLoading ? (
          <p className="py-10 text-center text-sm text-ink-muted">Carregando…</p>
        ) : !list.data?.length ? (
          <p className="card p-10 text-center text-sm text-ink-muted">Nenhum pagamento online neste período.</p>
        ) : (
          <ul className="space-y-3">
            {list.data.map((p) => {
              const s = statusText[p.status] ?? { label: p.status, tone: 'border-line bg-subtle text-ink-muted' };
              const when = formatDateTime(p.paidAt ?? p.createdAt);
              const canRefund = ['PAID', 'PARTIALLY_REFUNDED'].includes(p.status);
              return (
                <li key={p.id} className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-full border px-2.5 py-0.5 text-xs font-bold ${s.tone}`}>{s.label}</span>
                      <span className="text-sm font-semibold text-ink">
                        {p.method === 'PIX' ? 'Pix' : `Cartão${p.card ? ` ${p.card.brand ?? ''} final ${p.card.last4}` : ''}`}
                      </span>
                      <span className="text-xs text-ink-muted">
                        {when.date} · {when.time}
                      </span>
                    </div>
                    {p.isSubscription && <p className="text-sm text-ink-muted">Lavagem · mensalidade de assinatura</p>}
                    {p.storeOrder && (
                      <p className="text-sm text-ink-muted">
                        Conveniência · <span className="font-mono">{p.storeOrder.code}</span> · {p.storeOrder.customerName} ·{' '}
                        {FULFILLMENT_LABELS[p.storeOrder.fulfillment]}
                      </p>
                    )}
                    {p.appointment && (
                      <p className="text-sm text-ink-muted">
                        Lavagem · <span className="font-mono">{p.appointment.code}</span> · {p.appointment.customerName} · {p.appointment.vehicleLabel}{' '}
                        <span className="font-mono">{formatPlate(p.appointment.vehiclePlate)}</span>
                      </p>
                    )}
                    {['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED', 'DISPUTED'].includes(p.status) && (
                      <p className="text-xs text-ink-muted">
                        Para você {formatPrice(p.washerCents)} ·{' '}
                        {p.platformFeePercent > 0 ? `comissão ${formatPrice(p.platformCents)} (${p.platformFeePercent}%)` : 'sem comissão'}
                        {p.pixFeeCents > 0 && ` · taxa do Pix ${formatPrice(p.pixFeeCents)}`}
                        {p.customerFeeCents > 0 && ` · taxa paga pelo cliente ${formatPrice(p.customerFeeCents)}`}
                        {p.installments > 1 && ` · ${p.installments}x`}
                        {p.refundedCents > 0 && ` · estornado ${formatPrice(p.refundedCents)}`}
                      </p>
                    )}
                    {p.onPlatformAccount && ['PAID', 'PARTIALLY_REFUNDED'].includes(p.status) && (
                      <p className="text-xs font-semibold text-ink">Caiu na conta da plataforma: a sua parte é repassada.</p>
                    )}
                    {p.failureReason && <p className="text-xs text-danger">{p.failureReason}</p>}
                  </div>
                  <div className="flex flex-shrink-0 items-center gap-3 sm:flex-col sm:items-end">
                    <p className="text-lg font-extrabold text-ink">{formatPrice(p.amountCents)}</p>
                    {canRefund && (
                      <button type="button" onClick={() => setRefunding(p)} className="btn-secondary px-3 py-2">
                        <RotateCcw className="h-4 w-4" aria-hidden="true" />
                        Estornar
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        ))}

      {tab === 'events' &&
        (events.isLoading ? (
          <p className="py-10 text-center text-sm text-ink-muted">Carregando…</p>
        ) : !events.data?.length ? (
          <p className="card p-10 text-center text-sm text-ink-muted">Nenhum aviso do Pagar.me ainda.</p>
        ) : (
          <div className="space-y-3">
          <p className="text-sm text-ink-muted">
            A cada mudança num pagamento, o Pagar.me avisa o sistema, que registra sozinho no Caixa. Se algo não apareceu certo, use
            "Conferir de novo".
          </p>
          <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
            {events.data.map((e) => {
              const when = formatDateTime(e.createdAt);
              return (
                <li key={e.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-ink">{eventLabel(e.type)}</p>
                    <p className="text-xs text-ink-muted">
                      {when.date} · {when.time} ·{' '}
                      {e.processedAt
                        ? 'registrado no sistema'
                        : e.error
                          ? `não registrado (${e.attempts} tentativa${e.attempts === 1 ? '' : 's'})`
                          : 'aguardando registro'}
                    </p>
                    {e.resourceId && <p className="font-mono text-[11px] text-ink-muted">Código no Pagar.me: {e.resourceId}</p>}
                    {e.error && <p className="break-words text-xs text-danger">{e.error}</p>}
                  </div>
                  <button
                    type="button"
                    disabled={reprocess.isPending && reprocess.variables === e.id}
                    onClick={() => reprocess.mutate(e.id)}
                    className="btn-secondary self-start px-3 py-2 sm:self-auto"
                  >
                    <RefreshCw className="h-4 w-4" aria-hidden="true" />
                    Conferir de novo
                  </button>
                </li>
              );
            })}
          </ul>
          </div>
        ))}

      <RefundModal payment={refunding} onClose={() => setRefunding(null)} onDone={(m) => setNotice(m)} />
    </div>
  );
}

function RefundModal({ payment, onClose, onDone }: { payment: OnlinePaymentRow | null; onClose: () => void; onDone: (message: string) => void }) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  const remaining = payment ? payment.amountCents - payment.refundedCents : 0;
  const cents = parsePriceInput(value);

  const refund = useMutation({
    mutationFn: () =>
      api<{ message: string }>(`/admin/payments/${payment!.id}/refund`, {
        method: 'POST',
        body: { amountCents: cents !== null && cents < remaining ? cents : undefined, reason: reason.trim() || undefined },
      }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['admin'] });
      onDone(res.message);
      onClose();
    },
  });

  if (!payment) return null;
  const invalid = cents === null || cents <= 0 || cents > remaining;
  return (
    <Modal open onClose={onClose} title="Estornar pagamento" description="O dinheiro volta para o cliente pelo mesmo meio de pagamento.">
      <form
        key={payment.id}
        onSubmit={(e) => {
          e.preventDefault();
          if (!invalid && window.confirm(`Confirmar estorno de ${formatPrice(cents!)}? Isso não pode ser desfeito.`)) refund.mutate();
        }}
        className="space-y-4"
      >
        <p className="text-sm text-ink">
          {payment.appointment?.customerName} · pago {formatPrice(payment.amountCents)}
          {payment.refundedCents > 0 && ` · já estornado ${formatPrice(payment.refundedCents)}`}
        </p>
        <div>
          <label htmlFor="refund-value" className="label">Valor a estornar (R$)</label>
          <input
            id="refund-value"
            inputMode="decimal"
            value={value}
            placeholder={centsToInput(remaining)}
            onChange={(e) => setValue(e.target.value)}
            onFocus={() => !value && setValue(centsToInput(remaining))}
            aria-describedby="refund-help"
            className="field"
          />
          <p id="refund-help" className="mt-1 text-xs text-ink-muted">
            Até {formatPrice(remaining)}. O Pagar.me desfaz o split na mesma proporção (a comissão desse valor também volta).
          </p>
        </div>
        <div>
          <label htmlFor="refund-reason" className="label">Motivo (opcional)</label>
          <input id="refund-reason" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} className="field" />
        </div>
        {refund.error && <Alert tone="danger">{refund.error.message}</Alert>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-secondary">
            Voltar
          </button>
          <button type="submit" disabled={invalid || refund.isPending} className="btn-primary">
            {refund.isPending ? 'Estornando…' : cents !== null && cents > 0 ? `Estornar ${formatPrice(cents)}` : 'Estornar'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
