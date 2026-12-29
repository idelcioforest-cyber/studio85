import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { StoreSalePayment, storePaymentLabels } from '@autowash/shared';
import { api } from '../../lib/api';
import { formatDateTime, formatPrice, parsePriceInput } from '../../lib/format';
import { Modal } from '../Modal';
import { escapeHtml, printReceiptPaper } from './AdminStoreParts';

export interface RegisterEntry {
  id: string;
  type: 'SALE' | 'APP_ORDER' | 'REFUND' | 'SUPPLY' | 'WITHDRAWAL';
  method: StoreSalePayment;
  /** Positivo entrou, negativo saiu */
  amountCents: number;
  reason: string | null;
  at: string;
  by: string | null;
  order: {
    id: string;
    code: string;
    cancelled: boolean;
    subtotalCents: number;
    discountCents: number;
    totalCents: number;
    receivedCents: number | null;
    items: { name: string; unitLabel: string | null; quantity: number; unitPriceCents: number; totalCents: number }[];
  } | null;
}

export interface RegisterSummary {
  soldCents: number;
  salesCount: number;
  byMethod: { method: StoreSalePayment; cents: number }[];
  cashSalesCents: number;
  cashAppCents: number;
  cashRefundsCents: number;
  suppliesCents: number;
  withdrawalsCents: number;
  expectedCents: number;
  differenceCents: number | null;
}

export interface RegisterSession {
  id: string;
  openedAt: string;
  openedBy: string | null;
  openingCents: number;
  closedAt: string | null;
  closedBy: string | null;
  countedCents: number | null;
  closeNote: string | null;
  /** Só o dono e o gerente recebem os totais */
  summary: RegisterSummary | null;
  entries: RegisterEntry[];
}

export const REGISTER_KEY = ['admin', 'store', 'register'];
const STORE_NAME = 'Conveniência Studio 85';
export const shortName = (name: string | null) => (name ? name.split(' ').slice(0, 2).join(' ') : 'Entregador');
/** Quem fechou o caixa (sem ninguém: fechou sozinho à meia-noite) */
export const closedByText = (name: string | null) => (name ? `por ${shortName(name)}` : 'sozinho à meia-noite');
const when = (iso: string) => {
  const d = formatDateTime(iso);
  return `${d.date} às ${d.time}`;
};

export function differenceLabel(cents: number): { text: string; tone: string } {
  if (cents === 0) return { text: 'Conferiu', tone: 'text-success' };
  return cents > 0 ? { text: `Sobrou ${formatPrice(cents)}`, tone: 'text-warning' } : { text: `Faltou ${formatPrice(-cents)}`, tone: 'text-danger' };
}

export const ENTRY_LABEL: Record<RegisterEntry['type'], string> = {
  SALE: 'Venda',
  APP_ORDER: 'Pedido do app',
  REFUND: 'Venda cancelada',
  SUPPLY: 'Reforço de troco',
  WITHDRAWAL: 'Retirada',
};

/** Comprovante da venda de balcão (não substitui a nota fiscal) */
export function printSale(entry: RegisterEntry): boolean {
  const o = entry.order!;
  const esc = escapeHtml;
  return printReceiptPaper(
    `Comprovante ${o.code}`,
    `<h1>${STORE_NAME}</h1>
<p class="c">${esc(when(entry.at))}<br>Venda ${esc(o.code)} · ${esc(shortName(entry.by))}</p>
${o.cancelled ? '<div class="alert">VENDA CANCELADA</div>' : ''}
<hr>
<table>${o.items
      .map((i) => `<tr><td>${i.quantity}x ${esc(i.name)}${i.unitLabel ? ` (${esc(i.unitLabel)})` : ''}${i.quantity > 1 ? `<br>&nbsp;&nbsp;${formatPrice(i.unitPriceCents)} cada` : ''}</td><td class="r">${formatPrice(i.totalCents)}</td></tr>`)
      .join('')}</table>
<hr>
<table>
${o.discountCents ? `<tr><td>Produtos</td><td class="r">${formatPrice(o.subtotalCents)}</td></tr><tr><td>Desconto</td><td class="r">-${formatPrice(o.discountCents)}</td></tr>` : ''}
<tr class="big"><td>TOTAL</td><td class="r">${formatPrice(o.totalCents)}</td></tr>
<tr><td>${esc(storePaymentLabels[entry.method])}</td><td class="r">${formatPrice(o.receivedCents ?? o.totalCents)}</td></tr>
${o.receivedCents != null && o.receivedCents > o.totalCents ? `<tr><td>Troco</td><td class="r">${formatPrice(o.receivedCents - o.totalCents)}</td></tr>` : ''}
</table>
<hr>
<p class="c">Obrigado pela preferência!<br>NÃO É DOCUMENTO FISCAL</p>`,
  );
}

/** Linhas da conta do dinheiro: o que entrou e saiu da gaveta até o valor esperado */
function cashLines(s: RegisterSession): [string, number][] {
  const t = s.summary!;
  return (
    [
      ['Fundo de troco', s.openingCents],
      ['Vendas no balcão em dinheiro', t.cashSalesCents],
      ['Pedidos do app em dinheiro', t.cashAppCents],
      ['Reforços de troco', t.suppliesCents],
      ['Retiradas', -t.withdrawalsCents],
      ['Vendas canceladas', -t.cashRefundsCents],
    ] as [string, number][]
  ).filter(([, cents], i) => i === 0 || cents !== 0);
}

export function printClosing(s: RegisterSession): boolean {
  const esc = escapeHtml;
  const row = ([label, cents]: [string, number]) => `<tr><td>${esc(label)}</td><td class="r">${formatPrice(cents)}</td></tr>`;
  const t = s.summary;
  return printReceiptPaper(
    'Fechamento do caixa',
    `<h1>${STORE_NAME}</h1>
<p class="c b">FECHAMENTO DO CAIXA</p>
<p>Abertura: ${esc(when(s.openedAt))}<br>${esc(shortName(s.openedBy))}</p>
${s.closedAt ? `<p>Fechamento: ${esc(when(s.closedAt))}<br>${esc(s.closedBy ? shortName(s.closedBy) : 'Fechou sozinho à meia-noite')}</p>` : ''}
<hr>
${
  t
    ? `<p class="b">Vendido: ${formatPrice(t.soldCents)} (${t.salesCount} vendas)</p>
<table>${t.byMethod.filter((m) => m.cents !== 0).map((m) => row([storePaymentLabels[m.method], m.cents])).join('')}</table>
<hr><p class="b">Dinheiro na gaveta</p>
<table>${cashLines(s).map(row).join('')}${row(['Esperado', t.expectedCents])}</table>`
    : `<table>${row(['Fundo de troco', s.openingCents])}</table>`
}
<table>${s.countedCents != null ? `<tr class="big"><td>CONTADO</td><td class="r">${formatPrice(s.countedCents)}</td></tr>` : ''}</table>
${s.closedAt && s.countedCents == null ? '<p class="b">Ninguém contou o dinheiro.</p>' : ''}
${t?.differenceCents != null ? `<p class="b">${esc(differenceLabel(t.differenceCents).text)}</p>` : ''}
${s.closeNote ? `<p>Obs.: ${esc(s.closeNote)}</p>` : ''}
<hr><p>Assinatura:</p><br><br><hr>`,
  );
}

/** Botão de imprimir com aviso quando o navegador bloqueia a janela */
export function PrintButton({ onPrint, label, className = 'btn-secondary' }: { onPrint: () => boolean; label: string; className?: string }) {
  const [blocked, setBlocked] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setBlocked(!onPrint())} className={className}>
        <Printer className="h-4 w-4" aria-hidden="true" />
        {label}
      </button>
      {blocked && (
        <p className="text-xs text-danger" role="alert">
          O navegador bloqueou a janela de impressão. Libere os pop-ups deste site e tente de novo.
        </p>
      )}
    </>
  );
}

export function MoneyInput({
  id,
  label,
  value,
  onChange,
  hint,
  big = false,
  required = false,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  big?: boolean;
  required?: boolean;
}) {
  const invalid = value.trim() !== '' && parsePriceInput(value) == null;
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <div className="relative">
        <span className={`pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted ${big ? 'text-base' : 'text-xs'}`}>R$</span>
        <input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          required={required}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="0,00"
          aria-invalid={invalid}
          aria-describedby={invalid ? `${id}-erro` : hint ? `${id}-dica` : undefined}
          className={`field tabular-nums ${big ? 'py-3 pl-11 text-xl font-bold' : 'pl-8'}`}
        />
      </div>
      {invalid ? (
        <p id={`${id}-erro`} className="mt-1 text-xs text-danger">
          Escreva como 20 ou 20,50.
        </p>
      ) : (
        hint && (
          <p id={`${id}-dica`} className="mt-1 text-xs text-ink-muted">
            {hint}
          </p>
        )
      )}
    </div>
  );
}

export function FormError({ error }: { error: Error | null }) {
  return error ? (
    <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger" role="alert">
      {error.message}
    </p>
  ) : null;
}

/** Motivos prontos: um toque preenche o campo */
export function ReasonField({ id, label, value, onChange, options }: { id: string; label: string; value: string; onChange: (value: string) => void; options: string[] }) {
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <input id={id} required minLength={3} maxLength={160} value={value} onChange={(e) => onChange(e.target.value)} className="field" />
      <div className="mt-2 flex flex-wrap gap-1.5">
        {options.map((o) => (
          <button key={o} type="button" onClick={() => onChange(o)} aria-pressed={value === o} className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${value === o ? 'border-accent bg-accent/15 text-ink' : 'border-line-strong text-ink hover:bg-subtle'}`}>
            {o}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Reforço de troco ou retirada de dinheiro */
export function CashMoveModal({ type, onClose, onDone }: { type: 'SUPPLY' | 'WITHDRAWAL'; onClose: () => void; onDone: (message: string) => void }) {
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const cents = parsePriceInput(amount);
  const out = type === 'WITHDRAWAL';
  const save = useMutation({
    mutationFn: () => api<{ message: string }>('/admin/store/register/movements', { method: 'POST', body: { type, amountCents: cents, reason: reason || null } }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: REGISTER_KEY });
      onDone(res.message);
    },
  });
  return (
    <Modal open onClose={onClose} title={out ? 'Retirar dinheiro' : 'Pôr troco no caixa'} description={out ? 'Dinheiro que sai da gaveta (sangria).' : 'Dinheiro que entra na gaveta para dar troco.'}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        className="space-y-4"
      >
        <MoneyInput id="mv-valor" label="Valor" value={amount} onChange={setAmount} big required />
        {out && <ReasonField id="mv-motivo" label="Para que é a retirada?" value={reason} onChange={setReason} options={['Depósito no banco', 'Pagar fornecedor', 'Levado pelo dono']} />}
        <FormError error={save.error} />
        <button type="submit" disabled={!cents || (out && reason.trim().length < 3) || save.isPending} className="btn-primary w-full">
          {save.isPending ? 'Lançando…' : `${out ? 'Retirar' : 'Pôr'}${cents ? ` ${formatPrice(cents)}` : ''}`}
        </button>
      </form>
    </Modal>
  );
}

/** Fechamento: o funcionário só conta a gaveta; o dono vê o esperado e a diferença na hora */
export function CloseRegisterModal({ session, onClose, onClosed }: { session: RegisterSession; onClose: () => void; onClosed: (session: RegisterSession) => void }) {
  const queryClient = useQueryClient();
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  const cents = parsePriceInput(counted);
  const diff = session.summary && cents != null ? differenceLabel(cents - session.summary.expectedCents) : null;
  const save = useMutation({
    mutationFn: () => api<{ session: RegisterSession }>('/admin/store/register/close', { method: 'POST', body: { countedCents: cents, note: note || null } }),
    onSuccess: (res) => {
      onClosed(res.session);
      queryClient.invalidateQueries({ queryKey: REGISTER_KEY });
    },
  });
  return (
    <Modal open onClose={onClose} title="Fechar o caixa" description="Conte todo o dinheiro da gaveta, incluindo o fundo de troco.">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        className="space-y-4"
      >
        <MoneyInput id="fc-contado" label="Dinheiro contado" value={counted} onChange={setCounted} big required />
        {session.summary && <CashBreakdown session={session} />}
        {diff && (
          <p className={`text-center text-lg font-extrabold ${diff.tone}`} role="status">
            {diff.text}
          </p>
        )}
        <div>
          <label htmlFor="fc-obs" className="label">
            Observação <span className="font-normal text-ink-muted">(opcional)</span>
          </label>
          <input id="fc-obs" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} className="field" />
        </div>
        <FormError error={save.error} />
        <button type="submit" disabled={cents == null || save.isPending} className="btn-primary w-full">
          {save.isPending ? 'Fechando…' : 'Fechar o caixa'}
        </button>
      </form>
    </Modal>
  );
}

function CashBreakdown({ session }: { session: RegisterSession }) {
  return (
    <dl className="space-y-1 rounded-xl bg-subtle p-3 text-sm">
      {cashLines(session).map(([label, cents]) => (
        <div key={label} className="flex justify-between gap-3">
          <dt className="text-ink-muted">{label}</dt>
          <dd className="tabular-nums text-ink">{formatPrice(cents)}</dd>
        </div>
      ))}
      <div className="flex justify-between gap-3 border-t border-line pt-1 font-bold text-ink">
        <dt>Deveria ter na gaveta</dt>
        <dd className="tabular-nums">{formatPrice(session.summary!.expectedCents)}</dd>
      </div>
    </dl>
  );
}

/** Resumo de um caixa fechado (logo depois de fechar e nos anteriores) */
export function ClosedRegisterModal({ session: s, onClose }: { session: RegisterSession; onClose: () => void }) {
  const diff = s.summary?.differenceCents != null ? differenceLabel(s.summary.differenceCents) : null;
  return (
    <Modal open onClose={onClose} title="Caixa fechado" description={s.closedAt ? `${when(s.closedAt)} ${closedByText(s.closedBy)}` : undefined}>
      <div className="space-y-4">
        <div className="text-center">
          <p className="text-sm text-ink-muted">Dinheiro contado</p>
          {s.countedCents == null ? (
            <p className="text-xl font-extrabold text-ink">Ninguém contou o dinheiro</p>
          ) : (
            <p className="text-3xl font-black tabular-nums text-ink">{formatPrice(s.countedCents)}</p>
          )}
          {diff && <p className={`mt-1 text-lg font-extrabold ${diff.tone}`}>{diff.text}</p>}
          {!s.summary && <p className="mt-1 text-sm text-ink-muted">O dono confere os valores pelo painel dele.</p>}
        </div>
        {s.summary && (
          <>
            <CashBreakdown session={s} />
            <MethodTotals summary={s.summary} />
          </>
        )}
        {s.closeNote && <p className="text-sm text-ink">Observação: {s.closeNote}</p>}
        <div className="flex flex-col gap-2 sm:flex-row">
          <button type="button" onClick={onClose} className="btn-primary flex-1">
            Concluir
          </button>
          <PrintButton onPrint={() => printClosing(s)} label="Imprimir" />
        </div>
      </div>
    </Modal>
  );
}

export function MethodTotals({ summary }: { summary: RegisterSummary }) {
  return (
    <dl className="space-y-1 text-sm">
      <div className="flex justify-between gap-3 font-bold text-ink">
        <dt>
          Vendido · {summary.salesCount} {summary.salesCount === 1 ? 'venda' : 'vendas'}
        </dt>
        <dd className="tabular-nums">{formatPrice(summary.soldCents)}</dd>
      </div>
      {summary.byMethod.filter((m) => m.cents !== 0).map((m) => (
        <div key={m.method} className="flex justify-between gap-3">
          <dt className="text-ink-muted">{storePaymentLabels[m.method]}</dt>
          <dd className="tabular-nums text-ink">{formatPrice(m.cents)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Cancelar uma venda do balcão (dono): devolve ao estoque e tira o valor do caixa aberto */
export function CancelSaleModal({ entry, onClose, onDone }: { entry: RegisterEntry; onClose: () => void; onDone: (message: string) => void }) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const o = entry.order!;
  const cancel = useMutation({
    mutationFn: () => api<{ message: string }>(`/admin/store/register/sales/${o.id}/cancel`, { method: 'POST', body: { reason } }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'store'] });
      onDone(res.message);
    },
  });
  return (
    <Modal open onClose={onClose} title={`Cancelar a venda ${o.code}`} description={`${formatPrice(o.totalCents)} · ${storePaymentLabels[entry.method]}. Os itens voltam ao estoque.`}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          cancel.mutate();
        }}
        className="space-y-4"
      >
        <ReasonField id="cv-motivo" label="Motivo" value={reason} onChange={setReason} options={['Cliente desistiu', 'Produto errado', 'Pagamento errado']} />
        <FormError error={cancel.error} />
        <button type="submit" disabled={reason.trim().length < 3 || cancel.isPending} className="btn-danger w-full">
          {cancel.isPending ? 'Cancelando…' : 'Cancelar a venda'}
        </button>
      </form>
    </Modal>
  );
}
