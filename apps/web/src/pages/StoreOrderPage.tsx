import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Bell, BellRing, MapPin, RotateCcw, ShieldAlert, XCircle, PartyPopper, Store as StoreIcon, Bike, Timer, PackageCheck } from 'lucide-react';
import { storePaymentLabels } from '@autowash/shared';
import { api } from '../lib/api';
import { formatPrice } from '../lib/format';
import { StoreOrder, addressLine, cartActions, clockTime } from '../lib/store';
import { Modal } from '../components/Modal';
import { LiveMap } from '../components/store/LiveMap';
import { CourierCard, DeliveryCodeCard, HelpLink, OrderProgress, PaymentPanel, RatingBox, useStoreOrder } from '../components/store/OrderParts';

/** Toquezinho quando o pedido muda de etapa (só depois de a pessoa interagir com a página) */
function chime() {
  try {
    const ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    [880, 1320].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      osc.connect(gain);
      gain.connect(ctx.destination);
      const start = ctx.currentTime + i * 0.18;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.25, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.35);
      osc.start(start);
      osc.stop(start + 0.4);
    });
  } catch {
    // sem áudio: tudo bem
  }
}

const HEADLINES: Record<string, { title: (o: StoreOrder) => string; icon: typeof Bike }> = {
  AWAITING_PAYMENT: { title: () => 'Falta só pagar', icon: Timer },
  PLACED: { title: () => 'Pedido enviado! Esperando a loja confirmar', icon: Timer },
  ACCEPTED: { title: () => 'A loja está separando seu pedido', icon: PackageCheck },
  READY: { title: (o) => (o.fulfillment === 'PICKUP' ? 'Pronto! Pode vir buscar' : 'Pronto, já vai sair'), icon: StoreIcon },
  OUT_FOR_DELIVERY: { title: (o) => (o.timeline.arrivedAt ? 'O entregador chegou!' : 'Seu pedido está a caminho'), icon: Bike },
  DELIVERED: { title: (o) => (o.fulfillment === 'PICKUP' ? 'Pedido retirado. Aproveite!' : 'Entregue. Aproveite!'), icon: PartyPopper },
  CANCELLED: { title: () => 'Pedido cancelado', icon: XCircle },
};

/**
 * Acompanhamento do pedido: etapas com horário, previsão, código de entrega, entregador no mapa ao vivo,
 * pagamento pendente, cancelar, avaliar e pedir de novo. Atualiza sozinho e avisa quando muda.
 */
export default function StoreOrderPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: order, isLoading, isError, refetch } = useStoreOrder(id);
  const [toast, setToast] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [notifyState, setNotifyState] = useState<NotificationPermission | 'unsupported'>(() => ('Notification' in window ? Notification.permission : 'unsupported'));
  const last = useRef<{ status: string; arrived: boolean } | null>(null);

  // Mudou de etapa: som, vibração, aviso na tela e notificação do navegador (se liberada)
  useEffect(() => {
    if (!order) return;
    const now = { status: order.status, arrived: Boolean(order.timeline.arrivedAt) };
    const before = last.current;
    last.current = now;
    if (!before || (before.status === now.status && before.arrived === now.arrived)) return;
    const text = HEADLINES[order.status]?.title(order) ?? order.statusLabel;
    setToast(text);
    chime();
    navigator.vibrate?.([120, 60, 120]);
    if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
      new Notification(`Pedido ${order.code}`, { body: text, icon: '/logo-480.png', tag: order.id });
    }
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [order]);

  const refresh = useCallback(() => {
    refetch();
    queryClient.invalidateQueries({ queryKey: ['store', 'orders'] });
  }, [refetch, queryClient]);

  const reorder = () => {
    if (!order) return;
    for (const item of order.items) if (item.productId) cartActions.add(item.productId, item.quantity);
    navigate('/loja/sacola');
  };

  if (isLoading) return <p className="py-16 text-center text-sm text-ink-muted">Carregando pedido…</p>;
  if (isError || !order) {
    return (
      <div className="space-y-3 py-16 text-center">
        <p className="text-sm text-danger" role="alert">
          Pedido não encontrado.
        </p>
        <Link to="/loja/pedidos" className="btn-secondary">
          Meus pedidos
        </Link>
      </div>
    );
  }

  const head = HEADLINES[order.status];
  const Icon = head.icon;
  const live = !['DELIVERED', 'CANCELLED', 'AWAITING_PAYMENT'].includes(order.status);
  const showMap = order.status === 'OUT_FOR_DELIVERY' && (order.courierLocation || order.storeLocation);

  return (
    <div className="animate-fadeIn mx-auto max-w-3xl space-y-4 pb-10">
      <header className="flex items-center gap-3">
        <Link to="/loja/pedidos" className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-line-strong text-ink hover:bg-subtle" aria-label="Meus pedidos">
          <ArrowLeft className="h-5 w-5" aria-hidden="true" />
        </Link>
        <div className="min-w-0 flex-1">
          <p className="eyebrow">Pedido {order.code}</p>
          <p className="text-xs text-ink-muted">
            Feito às {clockTime(order.createdAt)} · {order.fulfillment === 'PICKUP' ? 'Retirada no Studio 85' : 'Entrega'}
          </p>
        </div>
        {live && notifyState === 'default' && (
          <button
            type="button"
            onClick={async () => setNotifyState(await Notification.requestPermission())}
            className="btn-secondary px-3 py-2 text-xs"
          >
            <Bell className="h-4 w-4" aria-hidden="true" />
            Avisar no celular
          </button>
        )}
        {live && notifyState === 'granted' && (
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-success">
            <BellRing className="h-4 w-4" aria-hidden="true" />
            Avisos ligados
          </span>
        )}
      </header>

      {toast && (
        <div role="status" className="fixed inset-x-3 top-20 z-50 mx-auto max-w-md animate-fadeIn rounded-2xl bg-ink px-4 py-3 text-center text-sm font-bold text-canvas shadow-2xl">
          {toast}
        </div>
      )}

      <section
        className={`relative overflow-hidden rounded-3xl p-5 sm:p-6 ${order.status === 'CANCELLED' ? 'bg-danger/10' : 'bg-zinc-950 text-white'}`}
        aria-labelledby="status-pedido"
      >
        {order.status !== 'CANCELLED' && (
          <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full opacity-50 blur-3xl" style={{ background: 'radial-gradient(circle, #f59e0b 0%, transparent 70%)' }} />
        )}
        <div className="relative flex items-start gap-4">
          <span
            className={`inline-flex h-14 w-14 flex-shrink-0 items-center justify-center rounded-2xl ${
              order.status === 'CANCELLED' ? 'bg-danger/15 text-danger' : 'bg-amber-400 text-zinc-950'
            } ${order.status === 'OUT_FOR_DELIVERY' && !order.timeline.arrivedAt ? 'animate-bounce' : ''}`}
          >
            <Icon className="h-7 w-7" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1" aria-live="polite">
            <h1 id="status-pedido" className={`text-xl font-black leading-tight sm:text-2xl ${order.status === 'CANCELLED' ? 'text-danger' : ''}`}>
              {head.title(order)}
            </h1>
            {live && order.fulfillment === 'DELIVERY' && (
              <p className="mt-1 text-sm text-zinc-300">
                Previsão de chegada{' '}
                <strong className="text-lg text-amber-400">
                  {clockTime(order.eta.from)} – {clockTime(order.eta.to)}
                </strong>
              </p>
            )}
            {live && order.fulfillment === 'PICKUP' && order.status !== 'READY' && (
              <p className="mt-1 text-sm text-zinc-300">
                Pronto por volta das <strong className="text-lg text-amber-400">{clockTime(order.eta.from)}</strong>
              </p>
            )}
            {order.status === 'CANCELLED' && order.cancelReason && <p className="mt-1 text-sm text-ink">{order.cancelReason}</p>}
            {order.status === 'DELIVERED' && order.timeline.deliveredAt && <p className="mt-1 text-sm text-zinc-300">Concluído às {clockTime(order.timeline.deliveredAt)}.</p>}
          </div>
        </div>
        {order.status !== 'CANCELLED' && order.status !== 'AWAITING_PAYMENT' && (
          <div className="relative mt-5 rounded-2xl bg-surface p-4 text-ink">
            <OrderProgress order={order} />
          </div>
        )}
      </section>

      {order.status === 'AWAITING_PAYMENT' && <PaymentPanel order={order} onChanged={refresh} />}

      {order.deliveryCode && order.status !== 'AWAITING_PAYMENT' && <DeliveryCodeCard code={order.deliveryCode} />}

      {order.status === 'OUT_FOR_DELIVERY' && <CourierCard order={order} />}

      {showMap && (
        <section aria-labelledby="mapa-entrega" className="space-y-2">
          <h2 id="mapa-entrega" className="flex items-center gap-2 text-sm font-bold text-ink">
            <span className="live-dot inline-block h-2 w-2 rounded-full bg-success text-success" aria-hidden="true" />
            {order.courierLocation ? `Ao vivo · atualizado às ${clockTime(order.courierLocation.at)}` : 'Esperando a localização do entregador'}
          </h2>
          <LiveMap
            store={order.storeLocation}
            courier={order.courierLocation}
            label={order.courierLocation ? 'Mapa com a posição do entregador e da loja' : 'Mapa com a posição da loja'}
          />
        </section>
      )}

      {order.hasAgeRestricted && ['PLACED', 'ACCEPTED', 'READY', 'OUT_FOR_DELIVERY'].includes(order.status) && (
        <p className="flex items-start gap-2 rounded-2xl border border-warning/30 bg-warning/10 p-4 text-sm font-semibold text-warning">
          <ShieldAlert className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
          Tenha um documento oficial com foto em mãos: o pedido tem bebida alcoólica e precisamos conferir a idade.
        </p>
      )}

      {order.status === 'DELIVERED' && <RatingBox order={order} onRated={refresh} />}

      <section className="card divide-y divide-line" aria-label="Detalhes do pedido">
        <div className="space-y-2 p-5">
          <h2 className="font-bold text-ink">Itens</h2>
          <ul className="space-y-1.5 text-sm">
            {order.items.map((i, idx) => (
              <li key={idx} className="flex justify-between gap-3">
                <span className="text-ink">
                  <strong>{i.quantity}×</strong> {i.name}
                  {i.unitLabel && <span className="text-ink-muted"> · {i.unitLabel}</span>}
                </span>
                <span className="font-semibold text-ink">{formatPrice(i.totalCents)}</span>
              </li>
            ))}
          </ul>
        </div>
        <dl className="space-y-1.5 p-5 pb-2 text-sm">
          <div className="flex justify-between">
            <dt className="text-ink-muted">Produtos</dt>
            <dd className="text-ink">{formatPrice(order.subtotalCents)}</dd>
          </div>
          {order.discountCents > 0 && (
            <div className="flex justify-between">
              <dt className="text-ink-muted">Desconto{order.couponCode ? ` (${order.couponCode})` : ''}</dt>
              <dd className="text-success">- {formatPrice(order.discountCents)}</dd>
            </div>
          )}
          {order.fulfillment === 'DELIVERY' && (
            <div className="flex justify-between">
              <dt className="text-ink-muted">Entrega</dt>
              <dd className="text-ink">{order.deliveryFeeCents ? formatPrice(order.deliveryFeeCents) : 'Grátis'}</dd>
            </div>
          )}
          <div className="flex justify-between border-t border-line pt-2 text-base font-extrabold">
            <dt className="text-ink">Total</dt>
            <dd className="text-ink">{formatPrice(order.totalCents)}</dd>
          </div>
        </dl>
        <div className="px-5 pb-5">
          <p className="text-xs text-ink-muted">
            {storePaymentLabels[order.paymentMethod]}
            {order.paid ? ' · pago' : order.paymentMethod === 'CASH' || order.paymentMethod === 'CARD_ON_DELIVERY' ? ` · pagar ${order.fulfillment === 'PICKUP' ? 'na retirada' : 'na entrega'}` : ''}
            {order.changeForCents ? ` · troco para ${formatPrice(order.changeForCents)}` : ''}
          </p>
        </div>
        {order.address && (
          <p className="flex items-start gap-2 p-5 text-sm text-ink">
            <MapPin className="mt-0.5 h-4 w-4 flex-shrink-0 text-accent-text" aria-hidden="true" />
            <span>
              {addressLine(order.address)}
              {order.address.referencePoint && <span className="block text-ink-muted">Referência: {order.address.referencePoint}</span>}
            </span>
          </p>
        )}
        {order.notes && <p className="p-5 text-sm text-ink-muted">Obs.: {order.notes}</p>}
      </section>

      <details className="card p-5 text-sm">
        <summary className="cursor-pointer font-bold text-ink">Histórico do pedido</summary>
        <ol className="mt-3 space-y-2 border-l-2 border-line pl-4">
          {order.events.map((e, i) => (
            <li key={i}>
              <span className="font-mono text-xs text-ink-muted">{clockTime(e.at)}</span> <span className="text-ink">{e.message}</span>
            </li>
          ))}
        </ol>
      </details>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <HelpLink order={order} />
        <div className="flex flex-wrap gap-2">
          {order.canCancel && (
            <button type="button" onClick={() => setCancelOpen(true)} className="btn-danger">
              Cancelar pedido
            </button>
          )}
          {['DELIVERED', 'CANCELLED'].includes(order.status) && (
            <button type="button" onClick={reorder} className="btn-primary">
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              Pedir de novo
            </button>
          )}
        </div>
      </div>

      <CancelDialog open={cancelOpen} order={order} onClose={() => setCancelOpen(false)} onDone={refresh} />
    </div>
  );
}

function CancelDialog({ open, order, onClose, onDone }: { open: boolean; order: StoreOrder; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const cancel = useMutation({
    mutationFn: () => api<{ message: string }>(`/store/orders/${order.id}/cancel`, { method: 'POST', body: { reason: reason || 'Cancelado pelo cliente' } }),
    onSuccess: () => {
      onDone();
      onClose();
    },
  });
  if (!open) return null;
  const reasons = ['Pedi errado', 'Demorou demais', 'Não preciso mais', 'Outro motivo'];
  return (
    <Modal open onClose={onClose} title="Cancelar o pedido?" description={order.paid ? 'O valor pago pelo app volta para você.' : 'Os itens voltam para a loja.'} size="sm">
      <div className="space-y-3">
        <fieldset className="space-y-2">
          <legend className="label">Motivo (opcional)</legend>
          {reasons.map((r) => (
            <label key={r} className="flex items-center gap-2 text-sm text-ink">
              <input type="radio" name="cancel-reason" checked={reason === r} onChange={() => setReason(r)} className="h-4 w-4 accent-amber-500" />
              {r}
            </label>
          ))}
        </fieldset>
        {cancel.error && (
          <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger" role="alert">
            {cancel.error.message}
          </p>
        )}
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={onClose} className="btn-secondary">
            Voltar
          </button>
          <button type="button" onClick={() => cancel.mutate()} disabled={cancel.isPending} className="btn-danger">
            {cancel.isPending ? 'Cancelando…' : 'Cancelar pedido'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
