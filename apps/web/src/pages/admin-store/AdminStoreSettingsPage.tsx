import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LocateFixed, Save } from 'lucide-react';
import { StoreDayHours, StoreOpenState } from '@autowash/shared';
import { api } from '../../lib/api';
import { StoreStateControls } from '../../components/store/AdminStoreParts';

interface Settings {
  storeName: string;
  tagline: string | null;
  isOpen: boolean;
  ordersEnabled: boolean;
  pausedUntil: string | null;
  hours: StoreDayHours[];
  deliveryEnabled: boolean;
  pickupEnabled: boolean;
  minOrderCents: number;
  freeDeliveryAboveCents: number | null;
  preparationMinutes: number;
  acceptCash: boolean;
  acceptCardOnDelivery: boolean;
  acceptPixOnline: boolean;
  acceptCardOnline: boolean;
  legalName: string | null;
  document: string | null;
  storeLat: number | null;
  storeLng: number | null;
  state: StoreOpenState;
}

const DAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const money = (c: number | null) => (c ? (c / 100).toFixed(2).replace('.', ',') : '');
const cents = (v: string) => Math.round(Number(v.replace(/\./g, '').replace(',', '.') || '0') * 100);

/** Ajustes da conveniência: abrir/pausar, horário, entrega e retirada, valores, pagamentos, dados legais e o mapa */
export default function AdminStoreSettingsPage() {
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: ['admin', 'store', 'settings'], queryFn: () => api<Settings>('/admin/store/settings') });
  const [f, setF] = useState<Settings | null>(null);
  const [minOrder, setMinOrder] = useState('');
  const [freeAbove, setFreeAbove] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [locating, setLocating] = useState<string | null>(null);
  useEffect(() => {
    if (data && !f) {
      setF(data);
      setMinOrder(money(data.minOrderCents));
      setFreeAbove(money(data.freeDeliveryAboveCents));
    }
  }, [data, f]);

  const save = useMutation({
    mutationFn: () => {
      const { state, pausedUntil, ...rest } = f!;
      return api<{ message: string }>('/admin/store/settings', {
        method: 'PUT',
        body: { ...rest, minOrderCents: cents(minOrder), freeDeliveryAboveCents: freeAbove ? cents(freeAbove) : null },
      });
    },
    onSuccess: (res) => {
      setMessage(res.message);
      queryClient.invalidateQueries({ queryKey: ['admin', 'store'] });
      queryClient.invalidateQueries({ queryKey: ['store'] });
    },
  });

  if (!f) return <p className="py-10 text-center text-sm text-ink-muted">Carregando…</p>;
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => {
    setMessage(null);
    setF((x) => (x ? { ...x, [k]: v } : x));
  };
  const setDay = (d: number, patch: Partial<StoreDayHours>) => set('hours', f.hours.map((h) => (h.dayOfWeek === d ? { ...h, ...patch } : h)));

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
      className="animate-fadeIn space-y-5 pb-10"
    >
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">Conveniência</p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">Ajustes da loja</h1>
        </div>
        <button type="submit" disabled={save.isPending} className="btn-primary">
          <Save className="h-4 w-4" aria-hidden="true" />
          {save.isPending ? 'Salvando…' : 'Salvar ajustes'}
        </button>
      </header>
      {message && (
        <p className="rounded-xl border border-success/30 bg-success/10 p-3 text-sm text-success" role="status">
          {message}
        </p>
      )}
      {save.error && (
        <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger" role="alert">
          {save.error.message}
        </p>
      )}

      <StoreStateControls state={data?.state} />

      <Section title="Loja">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="s-name" label="Nome na vitrine">
            <input id="s-name" required value={f.storeName} onChange={(e) => set('storeName', e.target.value)} className="field" />
          </Field>
          <Field id="s-tag" label="Frase do topo">
            <input id="s-tag" value={f.tagline ?? ''} onChange={(e) => set('tagline', e.target.value)} className="field" />
          </Field>
        </div>
        <Check checked={f.isOpen} onChange={(v) => set('isOpen', v)} label="Loja ligada" hint="Desligada, a vitrine mostra “fechada” e ninguém consegue pedir (para férias, por exemplo)." />
        <Check
          checked={f.ordersEnabled}
          onChange={(v) => set('ordersEnabled', v)}
          label="Receber pedidos pelo app"
          hint="Desligado, a vitrine fica aberta e o cliente monta a sacola, mas ainda não consegue finalizar. Ligue quando os produtos estiverem cadastrados."
        />
      </Section>

      <Section title="Horário de funcionamento" subtitle="Horário que passa da meia-noite também vale (ex.: 18:00 às 02:00).">
        <ul className="divide-y divide-line">
          {f.hours.map((h) => (
            <li key={h.dayOfWeek} className="flex flex-wrap items-center gap-3 py-2">
              <label className="flex w-32 items-center gap-2 text-sm font-semibold text-ink">
                <input type="checkbox" checked={h.isOpen} onChange={(e) => setDay(h.dayOfWeek, { isOpen: e.target.checked })} className="h-4 w-4 accent-amber-500" />
                {DAYS[h.dayOfWeek]}
              </label>
              {h.isOpen ? (
                <span className="flex items-center gap-2 text-sm text-ink-muted">
                  <label htmlFor={`open-${h.dayOfWeek}`} className="sr-only">
                    Abre
                  </label>
                  <input id={`open-${h.dayOfWeek}`} type="time" value={h.open} onChange={(e) => setDay(h.dayOfWeek, { open: e.target.value })} className="field w-28 font-mono" />
                  às
                  <label htmlFor={`close-${h.dayOfWeek}`} className="sr-only">
                    Fecha
                  </label>
                  <input id={`close-${h.dayOfWeek}`} type="time" value={h.close} onChange={(e) => setDay(h.dayOfWeek, { close: e.target.value })} className="field w-28 font-mono" />
                  {h.close === '00:00' && <span className="text-xs font-semibold text-ink">meia-noite</span>}
                </span>
              ) : (
                <span className="text-sm text-ink-muted">Fechado</span>
              )}
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Entrega e retirada">
        <div className="grid gap-2 sm:grid-cols-2">
          <Check checked={f.deliveryEnabled} onChange={(v) => set('deliveryEnabled', v)} label="Tele-entrega" hint="Bairros e taxas em Entregas." />
          <Check checked={f.pickupEnabled} onChange={(v) => set('pickupEnabled', v)} label="Retirada no Studio 85" hint="O cliente busca no balcão." />
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field id="s-prep" label="Tempo de separação (min)">
            <input id="s-prep" type="number" min={0} max={120} value={f.preparationMinutes} onChange={(e) => set('preparationMinutes', Number(e.target.value))} className="field" />
          </Field>
          <Field id="s-free" label="Entrega grátis acima de (R$)">
            <input id="s-free" inputMode="decimal" value={freeAbove} onChange={(e) => setFreeAbove(e.target.value)} className="field font-mono" placeholder="sem entrega grátis" />
          </Field>
          <Field id="s-min" label="Pedido mínimo (R$)">
            <input id="s-min" inputMode="decimal" value={minOrder} onChange={(e) => setMinOrder(e.target.value)} className="field font-mono" placeholder="sem mínimo" />
          </Field>
        </div>
        <p className="text-xs text-ink-muted">Dica: em vez de pedido mínimo, “entrega grátis acima de” estimula pedidos maiores sem barrar ninguém (o Procon já questionou pedido mínimo em apps).</p>
      </Section>

      <Section title="Formas de pagamento" subtitle="Pix e cartão pelo app usam o Pagar.me (o mesmo dos agendamentos) e só aparecem quando o recebimento online está liberado.">
        <div className="grid gap-2 sm:grid-cols-2">
          <Check checked={f.acceptPixOnline} onChange={(v) => set('acceptPixOnline', v)} label="Pix pelo app" hint="Aprovado na hora, sem taxa para o cliente." />
          <Check checked={f.acceptCardOnline} onChange={(v) => set('acceptCardOnline', v)} label="Cartão de crédito pelo app" hint="A taxa do cartão é paga pelo cliente." />
          <Check checked={f.acceptCash} onChange={(v) => set('acceptCash', v)} label="Dinheiro na entrega/retirada" hint="O cliente informa o troco." />
          <Check checked={f.acceptCardOnDelivery} onChange={(v) => set('acceptCardOnDelivery', v)} label="Maquininha na entrega/retirada" hint="Débito ou crédito." />
        </div>
      </Section>

      <Section title="Dados da loja online" subtitle="O Decreto 7.962/2013 pede razão social e CNPJ visíveis na loja online (aparecem no rodapé da vitrine).">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="s-legal" label="Razão social">
            <input id="s-legal" value={f.legalName ?? ''} onChange={(e) => set('legalName', e.target.value)} className="field" />
          </Field>
          <Field id="s-doc" label="CNPJ">
            <input id="s-doc" inputMode="numeric" value={f.document ?? ''} onChange={(e) => set('document', e.target.value)} className="field font-mono" placeholder="00.000.000/0000-00" />
          </Field>
        </div>
      </Section>

      <Section
        title="Posição da loja no mapa"
        subtitle="Usada no cálculo da tele por distância e no mapa do acompanhamento. Sem posição marcada, vale a Rua Amapá, 16. O jeito mais fácil: abra esta tela no celular dentro da loja e toque em “Usar minha localização”."
      >
        <div className="flex flex-wrap items-end gap-3">
          <Field id="s-lat" label="Latitude">
            <input id="s-lat" inputMode="decimal" value={f.storeLat ?? ''} onChange={(e) => set('storeLat', e.target.value ? Number(e.target.value) : null)} className="field w-40 font-mono" />
          </Field>
          <Field id="s-lng" label="Longitude">
            <input id="s-lng" inputMode="decimal" value={f.storeLng ?? ''} onChange={(e) => set('storeLng', e.target.value ? Number(e.target.value) : null)} className="field w-40 font-mono" />
          </Field>
          <button
            type="button"
            onClick={() => {
              if (!('geolocation' in navigator)) return setLocating('Este aparelho não informa a localização.');
              setLocating('Buscando…');
              navigator.geolocation.getCurrentPosition(
                (pos) => {
                  set('storeLat', Math.round(pos.coords.latitude * 1e6) / 1e6);
                  set('storeLng', Math.round(pos.coords.longitude * 1e6) / 1e6);
                  setLocating(`Pronto (precisão de ${Math.round(pos.coords.accuracy)} m). Salve os ajustes.`);
                },
                () => setLocating('Não foi possível pegar a localização (libere no navegador).'),
                { enableHighAccuracy: true, timeout: 15000 },
              );
            }}
            className="btn-secondary"
          >
            <LocateFixed className="h-4 w-4" aria-hidden="true" />
            Usar minha localização
          </button>
        </div>
        {locating && (
          <p className="text-xs text-ink-muted" role="status">
            {locating}
          </p>
        )}
      </Section>
    </form>
  );
}

function Section({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <section className="card space-y-3 p-5" aria-label={title}>
      <div>
        <h2 className="font-bold text-ink">{title}</h2>
        {subtitle && <p className="text-xs text-ink-muted">{subtitle}</p>}
      </div>
      {children}
    </section>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      {children}
    </div>
  );
}

function Check({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <label className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition ${checked ? 'border-accent bg-accent/10' : 'border-line-strong'}`}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 accent-amber-500" />
      <span className="text-sm">
        <span className="block font-semibold text-ink">{label}</span>
        <span className="block text-xs text-ink-muted">{hint}</span>
      </span>
    </label>
  );
}
