import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import { storePaymentLabels } from '@autowash/shared';
import { api } from '../../lib/api';
import { formatDateTime, formatPrice, parsePriceInput } from '../../lib/format';
import { clockTime } from '../../lib/store';
import { useAuth } from '../../context/AuthContext';
import { RegisterSale } from '../../components/store/RegisterSale';
import {
  CancelSaleModal,
  CashMoveModal,
  CloseRegisterModal,
  ClosedRegisterModal,
  ENTRY_LABEL,
  FormError,
  MethodTotals,
  MoneyInput,
  PrintButton,
  REGISTER_KEY,
  RegisterEntry,
  RegisterSession,
  differenceLabel,
  printSale,
  shortName,
} from '../../components/store/RegisterParts';

interface PastSession {
  id: string;
  openedAt: string;
  openedBy: string | null;
  closedAt: string;
  closedBy: string | null;
  soldCents: number;
  // Sem contagem quando o caixa fechou sozinho à meia-noite
  countedCents: number | null;
  differenceCents: number | null;
}

type View = 'sell' | 'entries' | 'history';

/** Caixa da conveniência: venda no balcão, movimento do dinheiro e fechamento */
export default function AdminStoreRegisterPage() {
  const { isAdmin } = useAuth();
  const [view, setView] = useState<View>('sell');
  const [moving, setMoving] = useState<'SUPPLY' | 'WITHDRAWAL' | null>(null);
  const [closing, setClosing] = useState(false);
  const [closed, setClosed] = useState<RegisterSession | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { data, isLoading, error } = useQuery({
    queryKey: REGISTER_KEY,
    queryFn: () => api<{ session: RegisterSession | null }>('/admin/store/register'),
    refetchInterval: 20_000,
  });
  const session = data?.session ?? null;
  const opened = session ? formatDateTime(session.openedAt) : null;
  const fromAnotherDay = opened != null && opened.date !== formatDateTime(new Date().toISOString()).date;
  const views: [View, string][] = [['sell', 'Vender'], ['entries', 'Movimento'], ...(isAdmin ? ([['history', 'Anteriores']] as [View, string][]) : [])];

  return (
    <div className="animate-fadeIn space-y-5">
      <header className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="eyebrow">Conveniência</p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">Caixa</h1>
          {session && opened && (
            <p className="mt-1 text-sm text-ink-muted">
              Aberto {fromAnotherDay ? `${opened.date} ` : ''}às {opened.time} por {shortName(session.openedBy)}
            </p>
          )}
        </div>
        {session && (
          <div className="grid grid-cols-3 gap-2 sm:flex">
            <button type="button" onClick={() => setMoving('SUPPLY')} className="btn-secondary px-2 py-2 sm:px-3">
              Pôr troco
            </button>
            <button type="button" onClick={() => setMoving('WITHDRAWAL')} className="btn-secondary px-2 py-2 sm:px-3">
              Retirar
            </button>
            <button type="button" onClick={() => setClosing(true)} className="btn-secondary px-2 py-2 sm:px-3">
              <Lock className="hidden h-4 w-4 sm:block" aria-hidden="true" />
              Fechar caixa
            </button>
          </div>
        )}
      </header>

      {!data && <FormError error={error} />}
      {isLoading && <p className="py-10 text-center text-sm text-ink-muted">Carregando o caixa…</p>}
      {fromAnotherDay && (
        <p className="rounded-xl border border-warning/30 bg-warning/10 p-3 text-sm font-semibold text-warning" role="status">
          Este caixa ficou aberto de outro dia. Feche e abra um novo para separar as contas.
        </p>
      )}
      {notice && (
        <p className="rounded-xl border border-success/30 bg-success/10 p-3 text-sm text-success" role="status">
          {notice}
        </p>
      )}

      {data && !session && (
        <>
          <OpenRegister onDone={() => setNotice(null)} />
          {isAdmin && <PastSessions />}
        </>
      )}
      {session && (
        <>
          <div className="inline-flex gap-1 rounded-xl bg-subtle p-1" role="group" aria-label="Partes do caixa">
            {views.map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={view === key}
                onClick={() => {
                  setView(key);
                  setNotice(null);
                }}
                className={`whitespace-nowrap rounded-lg px-3 py-2 text-sm font-semibold ${view === key ? 'bg-surface text-ink shadow-sm' : 'text-ink-muted'}`}
              >
                {label}
              </button>
            ))}
          </div>
          {view === 'sell' && <RegisterSale session={session} isAdmin={isAdmin} />}
          {view === 'entries' && <Entries session={session} isAdmin={isAdmin} onNotice={setNotice} />}
          {view === 'history' && <PastSessions />}
        </>
      )}

      {moving && (
        <CashMoveModal
          type={moving}
          onClose={() => setMoving(null)}
          onDone={(message) => {
            setMoving(null);
            setNotice(message);
          }}
        />
      )}
      {closing && session && (
        <CloseRegisterModal
          session={session}
          onClose={() => setClosing(false)}
          onClosed={(report) => {
            setClosing(false);
            setNotice(null);
            setView('sell');
            setClosed(report);
          }}
        />
      )}
      {closed && <ClosedRegisterModal session={closed} onClose={() => setClosed(null)} />}
    </div>
  );
}

function OpenRegister({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient();
  const [opening, setOpening] = useState('');
  const cents = opening.trim() === '' ? 0 : parsePriceInput(opening);
  const open = useMutation({
    mutationFn: () => api('/admin/store/register/open', { method: 'POST', body: { openingCents: cents } }),
    onSuccess: () => {
      onDone();
      return queryClient.invalidateQueries({ queryKey: REGISTER_KEY });
    },
  });
  return (
    <section className="card mx-auto max-w-md space-y-4 p-6" aria-labelledby="abrir">
      <div>
        <h2 id="abrir" className="text-lg font-bold text-ink">
          O caixa está fechado
        </h2>
        <p className="mt-1 text-sm text-ink-muted">Conte o dinheiro que já está na gaveta para dar troco e abra o caixa para vender no balcão.</p>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          open.mutate();
        }}
        className="space-y-4"
      >
        <MoneyInput id="ab-fundo" label="Fundo de troco" value={opening} onChange={setOpening} big hint="Sem dinheiro na gaveta? Deixe em branco." />
        <FormError error={open.error} />
        <button type="submit" disabled={cents == null || open.isPending} className="btn-primary w-full">
          {open.isPending ? 'Abrindo…' : 'Abrir o caixa'}
        </button>
      </form>
    </section>
  );
}

function Entries({ session, isAdmin, onNotice }: { session: RegisterSession; isAdmin: boolean; onNotice: (message: string | null) => void }) {
  const [cancelling, setCancelling] = useState<RegisterEntry | null>(null);
  return (
    <div className={session.summary ? 'grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start' : ''}>
      {session.summary && (
        <section className="card space-y-4 p-4 lg:order-last" aria-label="Totais deste caixa">
          <div>
            <p className="text-sm text-ink-muted">Deve ter na gaveta</p>
            <p className="text-3xl font-black tabular-nums text-ink">{formatPrice(session.summary.expectedCents)}</p>
          </div>
          <MethodTotals summary={session.summary} />
        </section>
      )}
      <EntryList entries={session.entries} onCancel={isAdmin ? setCancelling : undefined} />
      {cancelling && (
        <CancelSaleModal
          entry={cancelling}
          onClose={() => setCancelling(null)}
          onDone={(message) => {
            setCancelling(null);
            onNotice(message);
          }}
        />
      )}
    </div>
  );
}

function EntryList({ entries, onCancel }: { entries: RegisterEntry[]; onCancel?: (entry: RegisterEntry) => void }) {
  if (entries.length === 0) return <p className="card p-6 text-center text-sm text-ink-muted">Nada passou por este caixa ainda.</p>;
  return (
    <ul className="card divide-y divide-line">
      {entries.map((e) => {
        const voided = e.type === 'SALE' && e.order?.cancelled;
        const details = e.type === 'SALE' ? e.order?.items.map((i) => `${i.quantity}x ${i.name}`).join(', ') : e.reason;
        return (
          <li key={e.id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-ink">
                {ENTRY_LABEL[e.type]}
                {e.order ? ` ${e.order.code}` : ''}
                {voided && <span className="ml-2 rounded-full bg-danger/10 px-2 py-0.5 text-xs font-bold text-danger">Cancelada</span>}
              </p>
              {details && <p className="text-sm text-ink-muted">{details}</p>}
              <p className="text-xs text-ink-muted">
                {clockTime(e.at)} · {shortName(e.by)}
                {e.type === 'SUPPLY' || e.type === 'WITHDRAWAL' ? '' : ` · ${storePaymentLabels[e.method]}`}
              </p>
            </div>
            <div className="flex flex-shrink-0 flex-wrap items-center gap-2 sm:justify-end">
              <span className={`mr-auto text-lg font-extrabold tabular-nums sm:mr-2 ${e.amountCents < 0 ? 'text-danger' : 'text-ink'}`}>{formatPrice(e.amountCents)}</span>
              {e.type === 'SALE' && <PrintButton onPrint={() => printSale(e)} label="Comprovante" className="btn-secondary px-3 py-2 text-xs" />}
              {e.type === 'SALE' && !voided && onCancel && (
                <button type="button" onClick={() => onCancel(e)} aria-label={`Cancelar a venda ${e.order!.code}`} className="btn-danger px-3 py-2 text-xs">
                  Cancelar
                </button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Caixas fechados, com a diferença de cada um (só o dono) */
function PastSessions() {
  const [openId, setOpenId] = useState<string | null>(null);
  const { data = [], isLoading, error } = useQuery({ queryKey: [...REGISTER_KEY, 'sessions'], queryFn: () => api<PastSession[]>('/admin/store/register/sessions') });
  const { data: detail } = useQuery({
    queryKey: [...REGISTER_KEY, 'sessions', openId],
    queryFn: () => api<RegisterSession>(`/admin/store/register/sessions/${openId}`),
    enabled: openId != null,
  });
  return (
    <section className="space-y-3" aria-labelledby="anteriores">
      <h2 id="anteriores" className="font-bold text-ink">
        Caixas anteriores
      </h2>
      <FormError error={error} />
      {!isLoading && !error && data.length === 0 && <p className="card p-6 text-center text-sm text-ink-muted">Os caixas fechados aparecem aqui.</p>}
      {data.length > 0 && (
        <ul className="card divide-y divide-line">
          {data.map((s) => {
            const from = formatDateTime(s.openedAt);
            const diff = s.differenceCents == null ? { text: 'Sem contagem', tone: 'text-ink-muted' } : differenceLabel(s.differenceCents);
            return (
              <li key={s.id}>
                <button type="button" onClick={() => setOpenId(s.id)} className="flex w-full flex-col gap-1 p-4 text-left hover:bg-subtle sm:flex-row sm:items-center sm:justify-between">
                  <span>
                    <span className="block text-sm font-semibold text-ink">
                      {from.date} · {from.time} às {clockTime(s.closedAt)}
                    </span>
                    <span className="block text-xs text-ink-muted">{s.closedBy ? `Fechado por ${shortName(s.closedBy)}` : 'Fechou sozinho à meia-noite'}</span>
                  </span>
                  <span className="flex items-baseline gap-4 text-sm">
                    <span className="text-ink">
                      Vendido <strong className="tabular-nums">{formatPrice(s.soldCents)}</strong>
                    </span>
                    <strong className={diff.tone}>{diff.text}</strong>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {openId && detail?.id === openId && <ClosedRegisterModal session={detail} onClose={() => setOpenId(null)} />}
    </section>
  );
}
