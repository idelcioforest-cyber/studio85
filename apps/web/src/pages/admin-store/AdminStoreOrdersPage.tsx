import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, BellOff, Bike, Store as StoreIcon, Printer, Phone, ShieldAlert, MapPin, ChevronRight, Check, PackageCheck, XCircle, Clock } from 'lucide-react';
import { STORE_CANCEL_REASONS, StoreOpenState, StoreOrderStatus } from '@autowash/shared';
import { api } from '../../lib/api';
import { centsToInput, formatPrice, parsePriceInput } from '../../lib/format';
import { useAuth } from '../../context/AuthContext';
import { addressLine, clockTime } from '../../lib/store';
import { Modal } from '../../components/Modal';
import { AdminStoreOrder, STATUS_TONE, StoreStateControls, paymentSummary, printTicket, useMinutesSince } from '../../components/store/AdminStoreParts';

interface Board {
  date: string;
  state: StoreOpenState;
  orders: AdminStoreOrder[];
  couriers: { id: string; name: string; vehicle: string | null; phone: string | null }[];
}

const COLUMNS: { key: string; title: string; statuses: StoreOrderStatus[]; empty: string }[] = [
  { key: 'new', title: 'Novos', statuses: ['PLACED'], empty: 'Nenhum pedido novo.' },
  { key: 'picking', title: 'Separando', statuses: ['ACCEPTED'], empty: 'Nada sendo separado.' },
  { key: 'ready', title: 'Prontos', statuses: ['READY'], empty: 'Nada esperando.' },
  { key: 'route', title: 'Na rua', statuses: ['OUT_FOR_DELIVERY'], empty: 'Nenhuma entrega na rua.' },
  { key: 'done', title: 'Concluídos hoje', statuses: ['DELIVERED', 'CANCELLED'], empty: 'Nada concluído hoje.' },
];

const SOUND_KEY = 'studio85_store_sound';

/** Alarme de pedido novo: três bipes (repete até alguém aceitar) */
function alarm() {
  try {
    const ctx = new AudioContext();
    [0, 0.22, 0.44].forEach((delay, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.value = i === 2 ? 1175 : 880;
      osc.connect(gain);
      gain.connect(ctx.destination);
      const t = ctx.currentTime + delay;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.18, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      osc.start(t);
      osc.stop(t + 0.2);
    });
  } catch {
    // sem áudio
  }
}

/**
 * Quadro de pedidos da conveniência (ao vivo): novos com alarme até aceitar, separando, prontos, na rua e
 * concluídos. Cada cartão mostra o tempo, o pagamento, o +18 e os próximos passos.
 */
export default function AdminStoreOrdersPage() {
  const queryClient = useQueryClient();
  const [sound, setSound] = useState(() => {
    try {
      return localStorage.getItem(SOUND_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [tab, setTab] = useState('new');
  const [open, setOpen] = useState<AdminStoreOrder | null>(null);
  const { data, isLoading, isError } = useQuery({
    queryKey: ['admin', 'store', 'board'],
    queryFn: () => api<Board>('/admin/store/orders'),
    refetchInterval: 5000,
  });
  const orders = data?.orders ?? [];
  const fresh = orders.filter((o) => o.status === 'PLACED');
  const awaiting = orders.filter((o) => o.status === 'AWAITING_PAYMENT');
  const seen = useRef<Set<string> | null>(null);

  // Pedido novo: alarme (repete a cada 6 s enquanto houver pedido sem aceitar), título piscando e aviso do navegador
  useEffect(() => {
    const ids = new Set(fresh.map((o) => o.id));
    const brandNew = seen.current ? fresh.filter((o) => !seen.current!.has(o.id)) : [];
    seen.current = new Set([...(seen.current ?? []), ...ids]);
    if (brandNew.length && 'Notification' in window && Notification.permission === 'granted') {
      new Notification('Novo pedido na conveniência', { body: `${brandNew[0].code} · ${formatPrice(brandNew[0].totalCents)}`, icon: '/logo-480.png', tag: brandNew[0].id });
    }
  }, [fresh]);
  useEffect(() => {
    const base = document.title;
    if (!fresh.length) return;
    let on = false;
    const blink = setInterval(() => {
      on = !on;
      document.title = on ? `(${fresh.length}) Novo pedido!` : base;
    }, 1000);
    if (sound) alarm();
    const ring = sound ? setInterval(alarm, 6000) : null;
    return () => {
      clearInterval(blink);
      if (ring) clearInterval(ring);
      document.title = base;
    };
  }, [fresh.length, sound]);

  const toggleSound = async () => {
    const next = !sound;
    setSound(next);
    try {
      localStorage.setItem(SOUND_KEY, next ? '1' : '0');
    } catch {
      // ignora
    }
    if (next) {
      alarm();
      if ('Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
    }
  };

  const [notice, setNotice] = useState<string | null>(null);
  const act = useMutation({
    mutationFn: ({ id, action, body }: { id: string; action: string; body?: unknown }) => api(`/admin/store/orders/${id}/${action}`, { method: 'POST', body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin', 'store'] }),
  });

  const columns = COLUMNS.map((c) => ({ ...c, orders: orders.filter((o) => c.statuses.includes(o.status)) }));

  return (
    <div className="animate-fadeIn space-y-5">
      <header className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="eyebrow">Conveniência</p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">Pedidos</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StoreStateControls state={data?.state} compact />
          <button type="button" onClick={toggleSound} className={sound ? 'btn-primary px-3 py-2' : 'btn-secondary px-3 py-2'} aria-pressed={sound}>
            {sound ? <Bell className="h-4 w-4" aria-hidden="true" /> : <BellOff className="h-4 w-4" aria-hidden="true" />}
            {sound ? 'Som ligado' : 'Ligar som'}
          </button>
        </div>
      </header>

      {!sound && (
        <p className="rounded-xl border border-warning/30 bg-warning/10 p-3 text-sm font-semibold text-warning" role="status">
          Ligue o som para ouvir o alarme quando chegar pedido (o navegador só toca depois de um toque na tela).
        </p>
      )}
      {act.error && (
        <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger" role="alert">
          {act.error.message}
        </p>
      )}
      {notice && (
        <p className="rounded-xl border border-line bg-subtle p-3 text-sm text-ink" role="status">
          {notice}
        </p>
      )}
      {isLoading && <p className="py-10 text-center text-sm text-ink-muted">Carregando pedidos…</p>}
      {isError && (
        <p className="rounded-xl border border-danger/30 bg-danger/10 p-4 text-sm text-danger" role="alert">
          Não foi possível carregar os pedidos.
        </p>
      )}

      {/* Celular: uma coluna por vez */}
      <div className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4 xl:hidden" role="tablist" aria-label="Etapas">
        {columns.map((c) => (
          <button
            key={c.key}
            type="button"
            role="tab"
            aria-selected={tab === c.key}
            onClick={() => setTab(c.key)}
            className={`inline-flex flex-shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-1.5 text-sm font-semibold ${
              tab === c.key ? 'border-ink bg-ink text-canvas' : 'border-line-strong bg-surface text-ink-muted'
            }`}
          >
            {c.title}
            <span className={`rounded-full px-1.5 text-xs ${c.key === 'new' && c.orders.length ? 'bg-red-600 text-white' : 'bg-subtle text-ink'}`}>{c.orders.length}</span>
          </button>
        ))}
      </div>

      <div className="grid gap-4 xl:grid-cols-5">
        {columns.map((c) => (
          <section key={c.key} aria-labelledby={`col-${c.key}`} className={`min-w-0 space-y-3 ${tab === c.key ? '' : 'hidden xl:block'}`}>
            <h2 id={`col-${c.key}`} className="hidden items-center justify-between rounded-xl bg-subtle px-3 py-2 text-sm font-bold text-ink xl:flex">
              {c.title}
              <span className={`rounded-full px-2 text-xs ${c.key === 'new' && c.orders.length ? 'bg-red-600 text-white' : 'bg-surface text-ink'}`}>{c.orders.length}</span>
            </h2>
            {c.orders.length === 0 && <p className="rounded-xl border border-dashed border-line p-4 text-center text-xs text-ink-muted">{c.empty}</p>}
            <ul className="space-y-3">
              {(c.key === 'done' ? [...c.orders].reverse() : c.orders).map((o) => (
                <OrderCard key={o.id} order={o} couriers={data?.couriers ?? []} onOpen={() => setOpen(o)} onAct={(action, body) => act.mutate({ id: o.id, action, body })} busy={act.isPending && act.variables?.id === o.id} />
              ))}
            </ul>
          </section>
        ))}
      </div>

      {awaiting.length > 0 && (
        <p className="text-xs text-ink-muted">
          <Clock className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
          {awaiting.length} {awaiting.length === 1 ? 'pedido esperando' : 'pedidos esperando'} o cliente pagar pelo app ({awaiting.map((o) => o.code).join(', ')}). Entram em “Novos” quando o pagamento for confirmado.
        </p>
      )}

      <OrderDetails order={open ? orders.find((o) => o.id === open.id) ?? open : null} couriers={data?.couriers ?? []} onClose={() => setOpen(null)} onNotice={setNotice} />
    </div>
  );
}

function OrderCard({
  order: o,
  couriers,
  onOpen,
  onAct,
  busy,
}: {
  order: AdminStoreOrder;
  couriers: Board['couriers'];
  onOpen: () => void;
  onAct: (action: string, body?: unknown) => void;
  busy: boolean;
}) {
  const since = useMinutesSince(o.placedAt ?? o.createdAt);
  const [courier, setCourier] = useState(couriers[0]?.id ?? '');
  useEffect(() => {
    if (!courier && couriers[0]) setCourier(couriers[0].id);
  }, [couriers, courier]);
  const pay = paymentSummary(o);
  const late = o.status === 'PLACED' ? since >= 5 : ['ACCEPTED', 'READY', 'OUT_FOR_DELIVERY'].includes(o.status) && since > o.etaMaxMinutes;
  const units = o.items.reduce((s, i) => s + i.quantity, 0);
  const done = o.status === 'DELIVERED' || o.status === 'CANCELLED';
  return (
    <li className={`card overflow-hidden ${o.status === 'PLACED' ? 'border-red-500/60 shadow-lg shadow-red-500/10' : ''} ${done ? 'opacity-80' : ''}`}>
      <button type="button" onClick={onOpen} className="block w-full space-y-2 p-3 text-left hover:bg-subtle/60">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-sm font-black text-ink">{o.code}</span>
          {done ? (
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${STATUS_TONE[o.status]}`}>{o.status === 'CANCELLED' ? 'Cancelado' : `Entregue ${o.deliveredAt ? clockTime(o.deliveredAt) : ''}`}</span>
          ) : (
            <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${late ? 'bg-danger/15 text-danger' : 'bg-subtle text-ink'}`}>
              <Clock className="h-3 w-3" aria-hidden="true" />
              {since} min
            </span>
          )}
        </div>
        <p className="flex items-center gap-1.5 text-sm font-semibold text-ink">
          {o.fulfillment === 'PICKUP' ? <StoreIcon className="h-4 w-4 text-accent-text" aria-hidden="true" /> : <Bike className="h-4 w-4 text-accent-text" aria-hidden="true" />}
          <span className="truncate">
            {o.customerName.split(' ').slice(0, 2).join(' ')} · {o.fulfillment === 'PICKUP' ? 'Retirada' : o.neighborhood}
          </span>
        </p>
        <p className="text-xs text-ink-muted">
          {units} {units === 1 ? 'item' : 'itens'} · <strong className="text-ink">{formatPrice(o.totalCents)}</strong>
        </p>
        <div className="flex flex-wrap gap-1">
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${pay.tone}`}>{pay.text}</span>
          {o.hasAgeRestricted && <span className="rounded-full bg-zinc-950 px-2 py-0.5 text-[11px] font-bold text-amber-400">+18 · documento</span>}
          {o.courier && o.status === 'OUT_FOR_DELIVERY' && <span className="rounded-full bg-subtle px-2 py-0.5 text-[11px] font-semibold text-ink">{o.courier.name.split(' ')[0]}{o.arrivedAt ? ' · no local' : ''}</span>}
        </div>
        {o.status === 'CANCELLED' && o.cancelReason && <p className="text-xs text-ink-muted">{o.cancelReason}</p>}
      </button>

      {!done && (
        <div className="space-y-2 border-t border-line bg-subtle/50 p-2">
          {o.status === 'PLACED' && (
            <div className="grid grid-cols-[auto_1fr] gap-2">
              <button type="button" onClick={onOpen} className="btn-secondary px-2.5 py-2 text-xs">
                Recusar
              </button>
              <button type="button" disabled={busy} onClick={() => onAct('accept')} className="btn-primary py-2 text-sm">
                <Check className="h-4 w-4" aria-hidden="true" />
                Aceitar
              </button>
            </div>
          )}
          {o.status === 'ACCEPTED' && o.fulfillment === 'PICKUP' && (
            <button type="button" disabled={busy} onClick={() => onAct('ready')} className="btn-primary w-full py-2 text-sm">
              <PackageCheck className="h-4 w-4" aria-hidden="true" />
              Pronto para retirar
            </button>
          )}
          {((o.status === 'ACCEPTED' && o.fulfillment === 'DELIVERY') || (o.status === 'READY' && o.fulfillment === 'DELIVERY')) && (
            <div className="space-y-2">
              {o.status === 'ACCEPTED' && (
                <button type="button" disabled={busy} onClick={() => onAct('ready')} className="btn-secondary w-full py-1.5 text-xs">
                  Separado (esperando entregador)
                </button>
              )}
              <div className="flex gap-2">
                <label htmlFor={`courier-${o.id}`} className="sr-only">
                  Entregador
                </label>
                <select id={`courier-${o.id}`} value={courier} onChange={(e) => setCourier(e.target.value)} className="field min-w-0 flex-1 py-1.5 text-xs">
                  {couriers.length === 0 && <option value="">Sem entregador cadastrado</option>}
                  {couriers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <button type="button" disabled={busy} onClick={() => onAct('dispatch', { courierId: courier || null })} className="btn-primary px-3 py-1.5 text-xs">
                  <Bike className="h-4 w-4" aria-hidden="true" />
                  Despachar
                </button>
              </div>
            </div>
          )}
          {o.status === 'READY' && o.fulfillment === 'PICKUP' && (
            <button type="button" disabled={busy} onClick={onOpen} className="btn-primary w-full py-2 text-sm">
              Entregue no balcão
            </button>
          )}
          {o.status === 'OUT_FOR_DELIVERY' && (
            <button type="button" onClick={onOpen} className="btn-secondary w-full py-1.5 text-xs">
              Acompanhar entrega <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </li>
  );
}

/** Detalhes do pedido: itens, cliente, endereço, linha do tempo, comanda, concluir e cancelar com motivo */
function OrderDetails({ order: o, couriers, onClose, onNotice }: { order: AdminStoreOrder | null; couriers: Board['couriers']; onClose: () => void; onNotice: (message: string | null) => void }) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [code, setCode] = useState('');
  const [doc, setDoc] = useState(false);
  const { isAdmin } = useAuth();
  const [feeOpen, setFeeOpen] = useState(false);
  const [feeInput, setFeeInput] = useState('');
  const [feeReason, setFeeReason] = useState('');
  const [feeNotice, setFeeNotice] = useState<string | null>(null);
  useEffect(() => {
    setReason('');
    setCancelling(false);
    setCode('');
    setDoc(false);
    setFeeOpen(false);
    setFeeNotice(null);
  }, [o?.id]);
  const act = useMutation({
    mutationFn: ({ action, body }: { action: string; body?: unknown }) => api<{ message?: string }>(`/admin/store/orders/${o!.id}/${action}`, { method: 'POST', body }),
    onSuccess: (res, v) => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'store'] });
      // Ex.: entregue com o caixa fechado, o dinheiro não entra na conferência
      if (v.action === 'deliver') onNotice(res.message ?? null);
      if (v.action === 'cancel' || v.action === 'deliver') onClose();
      if (v.action === 'delivery-fee') {
        setFeeOpen(false);
        setFeeNotice(res.message ?? null);
      }
    },
  });
  if (!o) return null;
  const pay = paymentSummary(o);
  const profit = o.subtotalCents - o.discountCents - o.costCents;
  const canFinish = (o.fulfillment === 'DELIVERY' && o.status === 'OUT_FOR_DELIVERY') || (o.fulfillment === 'PICKUP' && ['ACCEPTED', 'READY'].includes(o.status));
  const canCancel = ['AWAITING_PAYMENT', 'PLACED', 'ACCEPTED', 'READY', 'OUT_FOR_DELIVERY'].includes(o.status);
  // Dono ou gerente muda a taxa de entrega enquanto o pedido está em aberto (pago pelo app: só para baixar)
  const canEditFee = isAdmin && o.fulfillment === 'DELIVERY' && ['PLACED', 'ACCEPTED', 'READY', 'OUT_FOR_DELIVERY'].includes(o.status);
  const feeCents = parsePriceInput(feeInput);
  const feeTooHigh = o.paid && feeCents != null && feeCents > o.deliveryFeeCents;
  return (
    <Modal open onClose={onClose} title={`Pedido ${o.code}`} description={`${o.statusLabel} · feito às ${clockTime(o.placedAt ?? o.createdAt)}`} size="lg">
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${pay.tone}`}>{pay.text}</span>
          {o.hasAgeRestricted && (
            <span className="inline-flex items-center gap-1 rounded-full bg-zinc-950 px-2.5 py-1 text-xs font-bold text-amber-400">
              <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
              Bebida alcoólica: conferir documento
            </span>
          )}
          {o.fulfillment === 'DELIVERY' && <span className="rounded-full bg-subtle px-2.5 py-1 text-xs font-semibold text-ink">{o.zoneName}</span>}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1 text-sm">
            <p className="font-bold text-ink">{o.customerName}</p>
            {o.customerPhone && (
              <a href={`tel:${o.customerPhone}`} className="inline-flex items-center gap-1.5 text-ink-muted underline underline-offset-2 hover:text-ink">
                <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                {o.customerPhone}
              </a>
            )}
            {o.address && (
              <p className="flex items-start gap-1.5 text-ink">
                <MapPin className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-accent-text" aria-hidden="true" />
                <span>
                  {addressLine(o.address)}
                  {o.address.referencePoint && <span className="block text-ink-muted">Ref.: {o.address.referencePoint}</span>}
                </span>
              </p>
            )}
            {o.notes && <p className="rounded-lg bg-warning/10 p-2 font-semibold text-warning">Obs.: {o.notes}</p>}
            {o.courier && <p className="text-ink-muted">Entregador: {o.courier.name}</p>}
            {o.rating && (
              <p className="text-ink-muted">
                Avaliação: {'★'.repeat(o.rating)}
                {o.ratingComment ? ` “${o.ratingComment}”` : ''}
              </p>
            )}
          </div>
          <div className="rounded-xl bg-subtle p-3 text-sm">
            <ul className="space-y-1">
              {o.items.map((i, idx) => (
                <li key={idx} className="flex justify-between gap-2">
                  <span className="text-ink">
                    <strong>{i.quantity}×</strong> {i.name}
                    {i.unitLabel && <span className="text-ink-muted"> · {i.unitLabel}</span>}
                  </span>
                  <span className="text-ink">{formatPrice(i.totalCents)}</span>
                </li>
              ))}
            </ul>
            <dl className="mt-2 space-y-0.5 border-t border-line pt-2 text-xs">
              {o.discountCents > 0 && (
                <div className="flex justify-between">
                  <dt className="text-ink-muted">Desconto {o.couponCode}</dt>
                  <dd className="text-ink">- {formatPrice(o.discountCents)}</dd>
                </div>
              )}
              {o.fulfillment === 'DELIVERY' && (
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink-muted">Entrega</dt>
                  <dd className="flex items-center gap-2 text-ink">
                    {formatPrice(o.deliveryFeeCents)}
                    {canEditFee && !feeOpen && (
                      <button
                        type="button"
                        onClick={() => {
                          setFeeInput(centsToInput(o.deliveryFeeCents));
                          setFeeReason('');
                          setFeeNotice(null);
                          setFeeOpen(true);
                        }}
                        className="rounded-md px-1.5 py-0.5 text-xs font-semibold text-accent-text underline underline-offset-2 hover:bg-surface"
                      >
                        Alterar
                      </button>
                    )}
                  </dd>
                </div>
              )}
              <div className="flex justify-between text-sm font-extrabold">
                <dt className="text-ink">Total</dt>
                <dd className="text-ink">{formatPrice(o.totalCents)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-ink-muted">Lucro bruto dos itens</dt>
                <dd className="text-ink">{formatPrice(profit)}</dd>
              </div>
            </dl>
          </div>
        </div>

        {feeOpen && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (feeCents == null || feeTooHigh) return;
              act.mutate({ action: 'delivery-fee', body: { deliveryFeeCents: feeCents, reason: feeReason.trim() || null } });
            }}
            className="space-y-2 rounded-xl border border-line p-3"
            aria-labelledby="fee-title"
          >
            <p id="fee-title" className="text-sm font-bold text-ink">
              Taxa de entrega deste pedido
            </p>
            <p className="text-xs text-ink-muted">
              {o.paid
                ? 'O cliente já pagou pelo app: você pode baixar a taxa ou zerar, e a diferença volta para ele pelo Pagar.me.'
                : 'Cobre o valor que quiser, de zero até R$ 500. O total do pedido e o valor a receber na entrega mudam junto.'}
            </p>
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <label htmlFor="fee-value" className="label">
                  Valor (R$)
                </label>
                <input
                  id="fee-value"
                  inputMode="decimal"
                  value={feeInput}
                  onChange={(e) => setFeeInput(e.target.value)}
                  className="field w-28"
                  aria-invalid={feeInput !== '' && (feeCents == null || feeTooHigh)}
                  aria-describedby="fee-hint"
                />
              </div>
              <button type="button" onClick={() => setFeeInput('0,00')} className="btn-secondary px-3 py-2 text-xs">
                Grátis
              </button>
              <div className="w-full min-w-0 sm:w-auto sm:flex-1">
                <label htmlFor="fee-reason" className="label">
                  Motivo (opcional)
                </label>
                <input id="fee-reason" maxLength={120} value={feeReason} onChange={(e) => setFeeReason(e.target.value)} className="field w-full" placeholder="Ex.: cliente perto, chuva, cortesia" />
              </div>
            </div>
            <p id="fee-hint" className={`text-xs ${feeInput !== '' && (feeCents == null || feeTooHigh) ? 'text-danger' : 'text-ink-muted'}`}>
              {feeCents == null
                ? 'Digite um valor, por exemplo 7,00.'
                : feeTooHigh
                  ? 'Já pago pelo app: não dá para aumentar a taxa.'
                  : `Total do pedido fica ${formatPrice(o.totalCents - o.deliveryFeeCents + feeCents)}.`}
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setFeeOpen(false)} className="btn-secondary px-3 py-2 text-xs">
                Voltar
              </button>
              <button type="submit" disabled={act.isPending || feeCents == null || feeTooHigh} className="btn-primary px-3 py-2 text-xs">
                Salvar taxa
              </button>
            </div>
          </form>
        )}
        {feeNotice && (
          <p className="rounded-xl border border-success/30 bg-success/10 p-3 text-sm text-success" role="status">
            {feeNotice}
          </p>
        )}

        <details className="text-sm">
          <summary className="cursor-pointer font-semibold text-ink">Linha do tempo</summary>
          <ol className="mt-2 space-y-1 border-l-2 border-line pl-3">
            {o.events.map((e, i) => (
              <li key={i} className="text-ink">
                <span className="font-mono text-xs text-ink-muted">{clockTime(e.at)}</span> {e.message}
              </li>
            ))}
          </ol>
        </details>

        {act.error && (
          <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger" role="alert">
            {act.error.message}
          </p>
        )}

        {canFinish && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              act.mutate({ action: 'deliver', body: { code: code || null, skipCode: o.fulfillment === 'PICKUP' || !code, documentChecked: o.hasAgeRestricted ? doc : undefined } });
            }}
            className="space-y-2 rounded-xl border border-line p-3"
          >
            <p className="text-sm font-bold text-ink">{o.fulfillment === 'PICKUP' ? 'Entregar no balcão' : 'Concluir a entrega'}</p>
            {o.fulfillment === 'DELIVERY' && (
              <div className="flex items-center gap-2">
                <label htmlFor="admin-code" className="text-xs text-ink-muted">
                  Código do cliente (opcional para a loja)
                </label>
                <input id="admin-code" inputMode="numeric" maxLength={4} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} className="field w-24 text-center font-mono" />
              </div>
            )}
            {o.hasAgeRestricted && (
              <label className="flex items-start gap-2 text-sm text-ink">
                <input type="checkbox" checked={doc} onChange={(e) => setDoc(e.target.checked)} className="mt-0.5 h-4 w-4 accent-amber-500" />
                Documento com foto conferido (18 anos ou mais)
              </label>
            )}
            <button type="submit" disabled={act.isPending || (o.hasAgeRestricted && !doc)} className="btn-primary w-full">
              <PackageCheck className="h-4 w-4" aria-hidden="true" />
              {o.fulfillment === 'PICKUP' ? 'Cliente retirou' : 'Marcar como entregue'}
            </button>
          </form>
        )}

        {cancelling ? (
          <div className="space-y-2 rounded-xl border border-danger/30 p-3">
            <p className="text-sm font-bold text-danger">Por que cancelar? (o cliente é avisado e o estoque volta)</p>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {STORE_CANCEL_REASONS.map((r) => (
                <label key={r} className="flex items-center gap-2 text-sm text-ink">
                  <input type="radio" name="store-cancel" checked={reason === r} onChange={() => setReason(r)} className="h-4 w-4 accent-amber-500" />
                  {r}
                </label>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setCancelling(false)} className="btn-secondary px-3 py-2 text-xs">
                Voltar
              </button>
              <button type="button" disabled={!reason || act.isPending} onClick={() => act.mutate({ action: 'cancel', body: { reason } })} className="btn-danger px-3 py-2 text-xs">
                <XCircle className="h-4 w-4" aria-hidden="true" />
                Cancelar pedido
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap justify-between gap-2">
            <button type="button" onClick={() => printTicket(o, 'Conveniência Studio 85')} className="btn-secondary">
              <Printer className="h-4 w-4" aria-hidden="true" />
              Imprimir comanda
            </button>
            <div className="flex flex-wrap gap-2">
              {o.status === 'PLACED' && (
                <button type="button" onClick={() => act.mutate({ action: 'accept' })} disabled={act.isPending} className="btn-primary">
                  <Check className="h-4 w-4" aria-hidden="true" />
                  Aceitar
                </button>
              )}
              {o.status === 'OUT_FOR_DELIVERY' && !o.arrivedAt && (
                <button type="button" onClick={() => act.mutate({ action: 'arrived' })} disabled={act.isPending} className="btn-secondary">
                  Entregador chegou
                </button>
              )}
              {canCancel && (
                <button type="button" onClick={() => setCancelling(true)} className="btn-danger">
                  Cancelar
                </button>
              )}
            </div>
          </div>
        )}
        {couriers.length === 0 && o.fulfillment === 'DELIVERY' && ['ACCEPTED', 'READY'].includes(o.status) && (
          <p className="text-xs text-ink-muted">Cadastre entregadores em Entregas para escolher quem leva o pedido.</p>
        )}
      </div>
    </Modal>
  );
}
