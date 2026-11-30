import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Navigation, Phone, MessageCircle, ShieldAlert, Banknote, Smartphone, CheckCircle2, MapPin, Radio, AlertTriangle, KeyRound, PackageCheck } from 'lucide-react';
import { COURIER_PROBLEM_REASONS, StorePaymentMethod } from '@autowash/shared';
import { api } from '../lib/api';
import { formatPrice } from '../lib/format';
import { StoreAddress, clockTime } from '../lib/store';
import { Modal } from '../components/Modal';

interface Delivery {
  id: string;
  code: string;
  customerName: string;
  customerPhone: string | null;
  address: StoreAddress | null;
  items: { name: string; unitLabel: string | null; quantity: number }[];
  notes: string | null;
  totalCents: number;
  paymentMethod: StorePaymentMethod;
  paid: boolean;
  changeForCents: number | null;
  hasAgeRestricted: boolean;
  arrivedAt: string | null;
  dispatchedAt: string | null;
}

interface CourierHome {
  courier: { name: string; vehicle: string | null };
  deliveries: Delivery[];
  today: { count: number; feesCents: number; cashCents: number; list: { code: string; deliveryFeeCents: number; deliveredAt: string; neighborhood: string | null }[] };
}

const SEND_EVERY_MS = 12_000;

function beep() {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.value = 988;
    gain.gain.setValueAtTime(0.2, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.5);
    osc.start();
    osc.stop(ctx.currentTime + 0.5);
  } catch {
    // sem áudio
  }
}

/**
 * Tela do entregador, aberta pelo link que o dono manda (sem login, sem app): entregas em andamento,
 * navegação, contato, o que receber, "Cheguei" e conclusão com o código do cliente. Enquanto há entrega na rua,
 * a posição vai para o mapa do cliente.
 */
export default function CourierPage() {
  const { token = '' } = useParams();
  const queryClient = useQueryClient();
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['courier', token],
    queryFn: () => api<CourierHome>(`/store/courier/${token}`),
    refetchInterval: 10_000,
  });
  const [sharing, setSharing] = useState<'off' | 'on' | 'denied' | 'unsupported'>('off');
  const [delivering, setDelivering] = useState<Delivery | null>(null);
  const [problemFor, setProblemFor] = useState<Delivery | null>(null);
  const lastSent = useRef(0);
  const count = useRef<number | null>(null);
  const active = data?.deliveries.length ?? 0;

  // Entrega nova chegou: som e vibração
  useEffect(() => {
    if (data == null) return;
    if (count.current != null && active > count.current) {
      beep();
      navigator.vibrate?.([200, 100, 200]);
    }
    count.current = active;
  }, [active, data]);

  // Localização só com entrega na rua; tela acesa enquanto isso
  useEffect(() => {
    if (active === 0) {
      setSharing('off');
      return;
    }
    if (!('geolocation' in navigator)) {
      setSharing('unsupported');
      return;
    }
    let lock: { release: () => Promise<void> } | null = null;
    (navigator as unknown as { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock
      ?.request('screen')
      .then((l) => (lock = l))
      .catch(() => undefined);
    const watch = navigator.geolocation.watchPosition(
      (pos) => {
        setSharing('on');
        if (Date.now() - lastSent.current < SEND_EVERY_MS) return;
        lastSent.current = Date.now();
        api(`/store/courier/${token}/location`, {
          method: 'POST',
          body: { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy },
        }).catch(() => undefined);
      },
      (err) => setSharing(err.code === err.PERMISSION_DENIED ? 'denied' : 'off'),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    );
    return () => {
      navigator.geolocation.clearWatch(watch);
      lock?.release().catch(() => undefined);
    };
  }, [active, token]);

  const arrived = useMutation({
    mutationFn: (id: string) => api(`/store/courier/${token}/orders/${id}/arrived`, { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['courier', token] }),
  });

  if (isLoading) return <Shell><p className="py-16 text-center text-sm text-ink-muted">Carregando entregas…</p></Shell>;
  if (isError || !data) {
    return (
      <Shell>
        <div className="space-y-2 py-16 text-center">
          <AlertTriangle className="mx-auto h-10 w-10 text-warning" aria-hidden="true" />
          <p className="font-bold text-ink">Link inválido</p>
          <p className="text-sm text-ink-muted">{(error as Error)?.message ?? 'Peça um link novo para a loja.'}</p>
        </div>
      </Shell>
    );
  }

  return (
    <Shell>
      <header className="rounded-3xl bg-zinc-950 p-5 text-white">
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-amber-400">Studio 85 · Entregas</p>
        <h1 className="mt-1 text-2xl font-black">Olá, {data.courier.name.split(' ')[0]}!</h1>
        {data.courier.vehicle && <p className="text-sm text-zinc-300">{data.courier.vehicle}</p>}
        <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-xl bg-white/10 p-2">
            <dt className="text-[11px] text-zinc-300">Entregas hoje</dt>
            <dd className="text-xl font-black">{data.today.count}</dd>
          </div>
          <div className="rounded-xl bg-white/10 p-2">
            <dt className="text-[11px] text-zinc-300">Taxas hoje</dt>
            <dd className="text-base font-black">{formatPrice(data.today.feesCents)}</dd>
          </div>
          <div className="rounded-xl bg-white/10 p-2">
            <dt className="text-[11px] text-zinc-300">Dinheiro recebido</dt>
            <dd className="text-base font-black">{formatPrice(data.today.cashCents)}</dd>
          </div>
        </dl>
      </header>

      {active > 0 && (
        <p
          className={`flex items-start gap-2 rounded-2xl p-3 text-sm font-semibold ${
            sharing === 'on' ? 'bg-success/10 text-success' : sharing === 'denied' ? 'bg-danger/10 text-danger' : 'bg-warning/15 text-warning'
          }`}
          role="status"
        >
          <Radio className={`mt-0.5 h-4 w-4 flex-shrink-0 ${sharing === 'on' ? 'animate-pulse' : ''}`} aria-hidden="true" />
          {sharing === 'on'
            ? 'Mostrando sua posição para o cliente. Deixe esta tela aberta durante a entrega.'
            : sharing === 'denied'
              ? 'Você não liberou a localização. O cliente não vai ver você no mapa (a entrega funciona igual).'
              : sharing === 'unsupported'
                ? 'Este celular não envia localização. A entrega funciona igual.'
                : 'Liberando a localização… aceite o pedido do navegador.'}
        </p>
      )}

      {active === 0 ? (
        <section className="card space-y-2 p-8 text-center">
          <PackageCheck className="mx-auto h-10 w-10 text-ink-muted" aria-hidden="true" />
          <p className="font-bold text-ink">Nenhuma entrega na rua agora</p>
          <p className="text-sm text-ink-muted">Quando a loja despachar um pedido para você, ele aparece aqui com um aviso.</p>
        </section>
      ) : (
        <ul className="space-y-4">
          {data.deliveries.map((d) => (
            <DeliveryCard
              key={d.id}
              d={d}
              onArrived={() => arrived.mutate(d.id)}
              arriving={arrived.isPending && arrived.variables === d.id}
              onDeliver={() => setDelivering(d)}
              onProblem={() => setProblemFor(d)}
            />
          ))}
        </ul>
      )}

      {data.today.list.length > 0 && (
        <details className="card p-4 text-sm">
          <summary className="cursor-pointer font-bold text-ink">Entregues hoje ({data.today.list.length})</summary>
          <ul className="mt-2 space-y-1">
            {data.today.list.map((o) => (
              <li key={o.code} className="flex justify-between text-ink-muted">
                <span>
                  {clockTime(o.deliveredAt)} · {o.code} {o.neighborhood ? `· ${o.neighborhood}` : ''}
                </span>
                <span>{formatPrice(o.deliveryFeeCents)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <p className="text-center text-xs text-ink-muted">Sua localização só é enviada enquanto há entrega em andamento e é apagada ao concluir.</p>

      <DeliverDialog token={token} delivery={delivering} onClose={() => setDelivering(null)} />
      <ProblemDialog token={token} delivery={problemFor} onClose={() => setProblemFor(null)} />
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto min-h-screen max-w-lg space-y-4 bg-canvas px-4 py-5">{children}</main>;
}

function DeliveryCard({ d, onArrived, arriving, onDeliver, onProblem }: { d: Delivery; onArrived: () => void; arriving: boolean; onDeliver: () => void; onProblem: () => void }) {
  const a = d.address;
  const query = a ? encodeURIComponent(`${a.street}, ${a.number} - ${a.neighborhood}, ${a.city} - ${a.state}`) : '';
  const phone = d.customerPhone?.replace(/\D/g, '').replace(/^55/, '');
  const change = d.paymentMethod === 'CASH' && d.changeForCents ? d.changeForCents - d.totalCents : 0;
  return (
    <li className="card overflow-hidden">
      <div className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-mono text-xs font-bold text-ink-muted">{d.code}</p>
            <p className="text-lg font-black text-ink">{d.customerName.split(' ').slice(0, 2).join(' ')}</p>
          </div>
          {d.arrivedAt ? (
            <span className="rounded-full bg-success/10 px-2.5 py-1 text-xs font-bold text-success">No local</span>
          ) : (
            <span className="rounded-full bg-accent/20 px-2.5 py-1 text-xs font-bold text-accent-text">A caminho</span>
          )}
        </div>
        {a && (
          <p className="flex items-start gap-2 text-base font-semibold text-ink">
            <MapPin className="mt-1 h-4 w-4 flex-shrink-0 text-accent-text" aria-hidden="true" />
            <span>
              {a.street}, {a.number}
              {a.complement ? ` · ${a.complement}` : ''}
              <span className="block text-sm font-normal text-ink-muted">
                {a.neighborhood}
                {a.referencePoint ? ` · ${a.referencePoint}` : ''}
              </span>
            </span>
          </p>
        )}
        <div className="grid grid-cols-2 gap-2">
          <a href={`https://www.google.com/maps/dir/?api=1&destination=${query}`} target="_blank" rel="noreferrer" className="btn-secondary px-2 text-xs">
            <Navigation className="h-4 w-4" aria-hidden="true" />
            Google Maps
          </a>
          <a href={`https://waze.com/ul?q=${query}&navigate=yes`} target="_blank" rel="noreferrer" className="btn-secondary px-2 text-xs">
            <Navigation className="h-4 w-4" aria-hidden="true" />
            Waze
          </a>
          {phone && (
            <>
              <a href={`tel:+55${phone}`} className="btn-secondary px-2 text-xs">
                <Phone className="h-4 w-4" aria-hidden="true" />
                Ligar
              </a>
              <a href={`https://wa.me/55${phone}`} target="_blank" rel="noreferrer" className="btn-secondary px-2 text-xs">
                <MessageCircle className="h-4 w-4" aria-hidden="true" />
                WhatsApp
              </a>
            </>
          )}
        </div>

        <div className={`rounded-xl p-3 text-sm font-semibold ${d.paid ? 'bg-success/10 text-success' : 'bg-warning/15 text-warning'}`}>
          {d.paid ? (
            <span className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              Pago pelo app · não cobrar
            </span>
          ) : d.paymentMethod === 'CASH' ? (
            <span className="flex items-start gap-2">
              <Banknote className="mt-0.5 h-4 w-4" aria-hidden="true" />
              <span>
                Receber {formatPrice(d.totalCents)} em dinheiro
                {change > 0 && <span className="block">Levar troco: {formatPrice(change)} (cliente paga com {formatPrice(d.changeForCents!)})</span>}
              </span>
            </span>
          ) : (
            <span className="flex items-center gap-2">
              <Smartphone className="h-4 w-4" aria-hidden="true" />
              Receber {formatPrice(d.totalCents)} na maquininha
            </span>
          )}
        </div>
        {d.hasAgeRestricted && (
          <p className="flex items-center gap-2 rounded-xl bg-zinc-950 p-3 text-sm font-black uppercase tracking-wide text-amber-400">
            <ShieldAlert className="h-5 w-5" aria-hidden="true" />
            Conferir documento com foto (+18)
          </p>
        )}
        <details className="text-sm">
          <summary className="cursor-pointer font-semibold text-ink">
            {d.items.reduce((s, i) => s + i.quantity, 0)} itens
          </summary>
          <ul className="mt-1 space-y-0.5 text-ink-muted">
            {d.items.map((i, idx) => (
              <li key={idx}>
                {i.quantity}× {i.name}
                {i.unitLabel ? ` · ${i.unitLabel}` : ''}
              </li>
            ))}
          </ul>
        </details>
        {d.notes && <p className="rounded-xl bg-subtle p-3 text-sm text-ink">Obs.: {d.notes}</p>}
      </div>
      <div className="grid grid-cols-[auto_1fr] gap-2 border-t border-line bg-subtle/60 p-3">
        <button type="button" onClick={onProblem} className="btn-secondary px-3 text-xs">
          Problema
        </button>
        {d.arrivedAt ? (
          <button type="button" onClick={onDeliver} className="btn-primary py-3 text-base">
            <KeyRound className="h-5 w-5" aria-hidden="true" />
            Concluir entrega
          </button>
        ) : (
          <button type="button" onClick={onArrived} disabled={arriving} className="btn-primary py-3 text-base">
            <MapPin className="h-5 w-5" aria-hidden="true" />
            {arriving ? 'Avisando…' : 'Cheguei'}
          </button>
        )}
      </div>
    </li>
  );
}

function DeliverDialog({ token, delivery, onClose }: { token: string; delivery: Delivery | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const [doc, setDoc] = useState(false);
  useEffect(() => {
    setCode('');
    setDoc(false);
  }, [delivery?.id]);
  const deliver = useMutation({
    mutationFn: () => api(`/store/courier/${token}/orders/${delivery!.id}/deliver`, { method: 'POST', body: { code, documentChecked: delivery!.hasAgeRestricted ? doc : undefined } }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['courier', token] });
      navigator.vibrate?.(150);
      onClose();
    },
  });
  if (!delivery) return null;
  return (
    <Modal open onClose={onClose} title="Concluir entrega" description="Peça ao cliente o código de 4 números que aparece no app dele." size="sm">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          deliver.mutate();
        }}
        className="space-y-4"
      >
        <div>
          <label htmlFor="delivery-code" className="label">
            Código do cliente
          </label>
          <input
            id="delivery-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={4}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
            className="field text-center font-mono text-3xl font-black tracking-[0.5em]"
            placeholder="••••"
            required
          />
        </div>
        {delivery.hasAgeRestricted && (
          <label className="flex items-start gap-2.5 rounded-xl bg-subtle p-3 text-sm font-semibold text-ink">
            <input type="checkbox" checked={doc} onChange={(e) => setDoc(e.target.checked)} className="mt-0.5 h-5 w-5 accent-amber-500" />
            Conferi um documento oficial com foto e o cliente tem 18 anos ou mais.
          </label>
        )}
        {deliver.error && (
          <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger" role="alert">
            {deliver.error.message}
          </p>
        )}
        <button type="submit" disabled={code.length !== 4 || (delivery.hasAgeRestricted && !doc) || deliver.isPending} className="btn-primary w-full py-3 text-base">
          {deliver.isPending ? 'Concluindo…' : 'Entregue'}
        </button>
      </form>
    </Modal>
  );
}

function ProblemDialog({ token, delivery, onClose }: { token: string; delivery: Delivery | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const report = useMutation({
    mutationFn: () => api(`/store/courier/${token}/orders/${delivery!.id}/problem`, { method: 'POST', body: { reason } }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['courier', token] });
      onClose();
    },
  });
  if (!delivery) return null;
  return (
    <Modal open onClose={onClose} title="Não deu para entregar?" description="O pedido volta para a loja decidir o que fazer." size="sm">
      <div className="space-y-3">
        <fieldset className="space-y-2">
          <legend className="sr-only">Motivo</legend>
          {COURIER_PROBLEM_REASONS.map((r) => (
            <label key={r} className="flex items-center gap-2 text-sm text-ink">
              <input type="radio" name="problem" checked={reason === r} onChange={() => setReason(r)} className="h-4 w-4 accent-amber-500" />
              {r}
            </label>
          ))}
        </fieldset>
        {report.error && (
          <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger" role="alert">
            {report.error.message}
          </p>
        )}
        <button type="button" disabled={!reason || report.isPending} onClick={() => report.mutate()} className="btn-primary w-full">
          {report.isPending ? 'Avisando…' : 'Avisar a loja'}
        </button>
      </div>
    </Modal>
  );
}
