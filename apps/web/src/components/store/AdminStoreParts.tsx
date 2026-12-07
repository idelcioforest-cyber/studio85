import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Pause, Play, Power } from 'lucide-react';
import { StoreFulfillment, StoreOpenState, StoreOrderStatus, StorePaymentMethod, storePaymentLabels } from '@autowash/shared';
import { api } from '../../lib/api';
import { formatPrice } from '../../lib/format';
import { StoreAddress, clockTime } from '../../lib/store';

export interface AdminStoreOrder {
  id: string;
  code: string;
  status: StoreOrderStatus;
  statusLabel: string;
  fulfillment: StoreFulfillment;
  paymentMethod: StorePaymentMethod;
  paid: boolean;
  changeForCents: number | null;
  customerName: string;
  customerPhone: string | null;
  address: StoreAddress | null;
  neighborhood: string | null;
  zoneName: string | null;
  items: { name: string; unitLabel: string | null; unitPriceCents: number; quantity: number; totalCents: number; isAgeRestricted: boolean }[];
  subtotalCents: number;
  discountCents: number;
  deliveryFeeCents: number;
  totalCents: number;
  costCents: number;
  couponCode: string | null;
  notes: string | null;
  hasAgeRestricted: boolean;
  deliveryCode: string;
  etaMinMinutes: number;
  etaMaxMinutes: number;
  courier: { id: string; name: string; phone: string | null } | null;
  courierLocationAt: string | null;
  createdAt: string;
  placedAt: string | null;
  acceptedAt: string | null;
  readyAt: string | null;
  dispatchedAt: string | null;
  arrivedAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  cancelledBy: string | null;
  rating: number | null;
  ratingComment: string | null;
  events: { status: StoreOrderStatus | null; message: string; actor: string; at: string }[];
}

/** Pagamento em poucas palavras para o cartão do pedido */
export function paymentSummary(o: Pick<AdminStoreOrder, 'paymentMethod' | 'paid' | 'changeForCents' | 'totalCents'>): { text: string; tone: string } {
  if (o.paid) return { text: o.paymentMethod === 'PIX_ONLINE' || o.paymentMethod === 'CARD_ONLINE' ? `Pago · ${storePaymentLabels[o.paymentMethod]}` : 'Pago', tone: 'bg-success/10 text-success' };
  if (o.paymentMethod === 'CASH') {
    return { text: o.changeForCents ? `Dinheiro · troco ${formatPrice(o.changeForCents - o.totalCents)}` : 'Dinheiro · sem troco', tone: 'bg-warning/15 text-warning' };
  }
  if (o.paymentMethod === 'CARD_ON_DELIVERY') return { text: 'Maquininha', tone: 'bg-warning/15 text-warning' };
  return { text: 'Aguardando pagamento', tone: 'bg-subtle text-ink-muted' };
}

/** Minutos desde um horário, atualizando sozinho */
export function useMinutesSince(iso: string | null) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 20_000);
    return () => clearInterval(t);
  }, []);
  return iso ? Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000)) : 0;
}

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * Abre a impressão numa janela própria, no formato da impressora térmica (80 mm; em 58 mm ela reduz).
 * Quem manda imprimir é esta página: a política de segurança do site não deixa a janela nova rodar script.
 * Devolve false se o navegador bloqueou a janela.
 */
export function printReceiptPaper(title: string, body: string): boolean {
  const win = window.open('', '_blank', 'width=420,height=640');
  if (!win) return false;
  win.document.open();
  win.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>
  @page { size: 80mm auto; margin: 3mm; }
  * { box-sizing: border-box; }
  body { width: 74mm; margin: 0 auto; font: 12px/1.35 'Courier New', monospace; color: #000; }
  h1 { font-size: 16px; margin: 0; text-align: center; }
  .c { text-align: center; } .b { font-weight: 700; } .big { font-size: 18px; font-weight: 700; }
  hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; }
  table { width: 100%; border-collapse: collapse; } td { vertical-align: top; padding: 1px 0; } td.r { text-align: right; white-space: nowrap; }
  .alert { border: 2px solid #000; padding: 4px; text-align: center; font-weight: 700; margin: 6px 0; }
</style></head><body>${body}</body></html>`);
  win.document.close();
  win.onafterprint = () => win.close();
  setTimeout(() => {
    win.focus();
    win.print();
  }, 150);
  return true;
}

/** Comanda do pedido: itens, endereço, pagamento, troco e aviso de documento (+18) */
export function printTicket(o: AdminStoreOrder, storeName: string) {
  const esc = escapeHtml;
  const a = o.address;
  const pay = paymentSummary(o).text;
  return printReceiptPaper(
    `Comanda ${o.code}`,
    `<h1>${esc(storeName)}</h1>
<p class="c">${new Date(o.placedAt ?? o.createdAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}</p>
<p class="c big">${esc(o.code)}</p>
<p class="c b">${o.fulfillment === 'PICKUP' ? 'RETIRADA NO BALCÃO' : 'ENTREGA'}</p>
<hr>
<p class="b">${esc(o.customerName)}</p>
${o.customerPhone ? `<p>Tel: ${esc(o.customerPhone)}</p>` : ''}
${a ? `<p>${esc(a.street)}, ${esc(a.number)}${a.complement ? ` - ${esc(a.complement)}` : ''}<br>${esc(a.neighborhood)} - ${esc(a.city)}/${esc(a.state)}${a.referencePoint ? `<br>Ref.: ${esc(a.referencePoint)}` : ''}</p>` : ''}
<hr>
<table>${o.items.map((i) => `<tr><td>${i.quantity}x ${esc(i.name)}${i.unitLabel ? ` (${esc(i.unitLabel)})` : ''}${i.isAgeRestricted ? ' *' : ''}</td><td class="r">${formatPrice(i.totalCents)}</td></tr>`).join('')}</table>
<hr>
<table>
<tr><td>Produtos</td><td class="r">${formatPrice(o.subtotalCents)}</td></tr>
${o.discountCents ? `<tr><td>Desconto${o.couponCode ? ` (${esc(o.couponCode)})` : ''}</td><td class="r">-${formatPrice(o.discountCents)}</td></tr>` : ''}
${o.fulfillment === 'DELIVERY' ? `<tr><td>Entrega</td><td class="r">${o.deliveryFeeCents ? formatPrice(o.deliveryFeeCents) : 'Grátis'}</td></tr>` : ''}
<tr class="big"><td>TOTAL</td><td class="r">${formatPrice(o.totalCents)}</td></tr>
</table>
<p class="b">${esc(pay)}</p>
${!o.paid && o.paymentMethod === 'CASH' && o.changeForCents ? `<p>Cliente paga com ${formatPrice(o.changeForCents)}</p>` : ''}
${o.hasAgeRestricted ? `<div class="alert">* BEBIDA ALCOÓLICA<br>CONFERIR DOCUMENTO COM FOTO</div>` : ''}
${o.notes ? `<hr><p class="b">Obs.: ${esc(o.notes)}</p>` : ''}
${o.fulfillment === 'DELIVERY' ? `<hr><p class="c">Peça ao cliente o código de entrega<br>(não está impresso aqui)</p>` : ''}`,
  );
}

/** Situação da loja e os botões de pausar/abrir (painel, quadro e ajustes) */
export function StoreStateControls({ state, compact = false }: { state: StoreOpenState | undefined; compact?: boolean }) {
  const queryClient = useQueryClient();
  const done = () => {
    queryClient.invalidateQueries({ queryKey: ['admin', 'store'] });
    queryClient.invalidateQueries({ queryKey: ['store', 'info'] });
  };
  const pause = useMutation({ mutationFn: (minutes: number | null) => api('/admin/store/pause', { method: 'POST', body: { minutes } }), onSuccess: done });
  const resume = useMutation({ mutationFn: () => api('/admin/store/resume', { method: 'POST' }), onSuccess: done });
  if (!state) return null;
  const label =
    state.reason === 'OPEN'
      ? `Aberta${state.closesAt ? ` até ${state.closesAt}` : ''}`
      : state.reason === 'PAUSED'
        ? `Pausada${state.pausedUntil ? ` até ${clockTime(state.pausedUntil)}` : ''}`
        : state.reason === 'CLOSED_OWNER'
          ? 'Loja desligada'
          : `Fechada${state.opensLabel ? ` · abre ${state.opensLabel}` : ''}`;
  return (
    <div className={`flex flex-wrap items-center gap-2 ${compact ? '' : 'rounded-2xl border border-line bg-surface p-3'}`}>
      <span
        className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-bold ${
          state.open ? 'bg-success/10 text-success' : state.reason === 'PAUSED' ? 'bg-warning/15 text-warning' : 'bg-danger/10 text-danger'
        }`}
        role="status"
      >
        <span className={`h-2 w-2 rounded-full bg-current ${state.open ? 'live-dot' : ''}`} aria-hidden="true" />
        {label}
      </span>
      {state.open && (
        <>
          <button type="button" onClick={() => pause.mutate(30)} disabled={pause.isPending} className="btn-secondary px-2.5 py-1.5 text-xs">
            <Pause className="h-3.5 w-3.5" aria-hidden="true" />
            Pausar 30 min
          </button>
          <button type="button" onClick={() => pause.mutate(60)} disabled={pause.isPending} className="btn-secondary px-2.5 py-1.5 text-xs">
            1 h
          </button>
          <button type="button" onClick={() => pause.mutate(null)} disabled={pause.isPending} className="btn-secondary px-2.5 py-1.5 text-xs">
            <Power className="h-3.5 w-3.5" aria-hidden="true" />
            Fechar por hoje
          </button>
        </>
      )}
      {(state.reason === 'PAUSED' || state.reason === 'CLOSED_OWNER') && (
        <button type="button" onClick={() => resume.mutate()} disabled={resume.isPending} className="btn-primary px-3 py-1.5 text-xs">
          <Play className="h-3.5 w-3.5" aria-hidden="true" />
          Abrir para pedidos
        </button>
      )}
    </div>
  );
}

export const STATUS_TONE: Record<StoreOrderStatus, string> = {
  AWAITING_PAYMENT: 'bg-subtle text-ink-muted',
  PLACED: 'bg-danger/10 text-danger',
  ACCEPTED: 'bg-info/15 text-info',
  READY: 'bg-accent/20 text-accent-text',
  OUT_FOR_DELIVERY: 'bg-accent/20 text-accent-text',
  DELIVERED: 'bg-success/10 text-success',
  CANCELLED: 'bg-subtle text-ink-muted',
};
