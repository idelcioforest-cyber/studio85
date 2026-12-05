import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Pencil, Trash2, Link2, Copy, MessageCircle, Bike, MapPinned, RefreshCw, Save } from 'lucide-react';
import { api } from '../../lib/api';
import { formatPrice } from '../../lib/format';
import { minutesRange } from '../../lib/store';
import { Modal } from '../../components/Modal';

interface Courier {
  id: string;
  name: string;
  phone: string | null;
  vehicle: string | null;
  isActive: boolean;
  onRoute: number;
  deliveredToday: number;
  feesToday: number;
}

const linkFor = (token: string) => `${window.location.origin}/entregador/${token}`;

/** Entregas: valor da tele por distância e entregadores (cada um com o seu link, sem app) */
export default function AdminStoreDeliveryPage() {
  const [courierEdit, setCourierEdit] = useState<Courier | 'new' | null>(null);
  const [link, setLink] = useState<{ name: string; phone: string | null; token: string } | null>(null);
  const queryClient = useQueryClient();
  const { data: couriers = [] } = useQuery({ queryKey: ['admin', 'store', 'couriers'], queryFn: () => api<Courier[]>('/admin/store/couriers'), refetchInterval: 30_000 });
  const regenerate = useMutation({
    mutationFn: (c: Courier) => api<{ token: string }>(`/admin/store/couriers/${c.id}/link`, { method: 'POST' }).then((r) => ({ ...r, c })),
    onSuccess: ({ token, c }) => {
      setLink({ name: c.name, phone: c.phone, token });
      queryClient.invalidateQueries({ queryKey: ['admin', 'store', 'couriers'] });
    },
  });

  return (
    <div className="animate-fadeIn space-y-6">
      <header>
        <p className="eyebrow">Conveniência</p>
        <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">Entregas</h1>
      </header>

      <DeliveryPricingSection />

      <section className="space-y-3" aria-labelledby="entregadores">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 id="entregadores" className="flex items-center gap-2 text-lg font-bold text-ink">
              <Bike className="h-5 w-5 text-accent-text" aria-hidden="true" />
              Entregadores
            </h2>
            <p className="text-sm text-ink-muted">Cada entregador recebe um link próprio: abre no celular, sem login e sem app.</p>
          </div>
          <button type="button" onClick={() => setCourierEdit('new')} className="btn-primary">
            <Plus className="h-4 w-4" aria-hidden="true" />
            Novo entregador
          </button>
        </div>
        <ul className="grid gap-3 md:grid-cols-2">
          {couriers.map((c) => (
            <li key={c.id} className={`card space-y-3 p-4 ${c.isActive ? '' : 'opacity-60'}`}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-bold text-ink">{c.name}</p>
                  <p className="text-sm text-ink-muted">
                    {c.vehicle ?? 'Sem veículo informado'}
                    {c.phone ? ` · ${c.phone}` : ''}
                  </p>
                </div>
                <button type="button" onClick={() => setCourierEdit(c)} className="btn-secondary px-2.5 py-1.5 text-xs" aria-label={`Editar ${c.name}`}>
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  Editar
                </button>
              </div>
              <dl className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl bg-subtle p-2">
                  <dt className="text-[11px] text-ink-muted">Na rua</dt>
                  <dd className="font-black text-ink">{c.onRoute}</dd>
                </div>
                <div className="rounded-xl bg-subtle p-2">
                  <dt className="text-[11px] text-ink-muted">Hoje</dt>
                  <dd className="font-black text-ink">{c.deliveredToday}</dd>
                </div>
                <div className="rounded-xl bg-subtle p-2">
                  <dt className="text-[11px] text-ink-muted">Taxas hoje</dt>
                  <dd className="text-sm font-black text-ink">{formatPrice(c.feesToday)}</dd>
                </div>
              </dl>
              <button
                type="button"
                onClick={() => {
                  if (window.confirm(`Gerar um link novo para ${c.name}? O link antigo para de funcionar.`)) regenerate.mutate(c);
                }}
                className="btn-secondary w-full px-3 py-2 text-xs"
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                Gerar link de acesso
              </button>
            </li>
          ))}
        </ul>
        {couriers.length === 0 && <p className="card p-6 text-center text-sm text-ink-muted">Cadastre quem faz as entregas para despachar os pedidos.</p>}
      </section>

      <CourierForm courier={courierEdit} onClose={() => setCourierEdit(null)} onCreated={(c) => setLink(c)} />
      <LinkModal link={link} onClose={() => setLink(null)} />
    </div>
  );
}

function CourierForm({ courier, onClose, onCreated }: { courier: Courier | 'new' | null; onClose: () => void; onCreated: (c: { name: string; phone: string | null; token: string }) => void }) {
  const queryClient = useQueryClient();
  const editing = courier && courier !== 'new' ? courier : null;
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [active, setActive] = useState(true);
  const [loaded, setLoaded] = useState<string | null>(null);
  const key = courier === 'new' ? 'new' : courier?.id ?? null;
  if (key !== loaded) {
    setLoaded(key);
    setName(editing?.name ?? '');
    setPhone(editing?.phone ?? '');
    setVehicle(editing?.vehicle ?? '');
    setActive(editing?.isActive ?? true);
  }
  const save = useMutation({
    mutationFn: () => {
      const body = { name, phone: phone || null, vehicle: vehicle || null, isActive: active };
      return editing ? api<{ token?: string }>(`/admin/store/couriers/${editing.id}`, { method: 'PUT', body }) : api<{ token?: string }>('/admin/store/couriers', { method: 'POST', body });
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'store'] });
      onClose();
      if (res.token) onCreated({ name, phone: phone || null, token: res.token });
    },
  });
  if (!courier) return null;
  return (
    <Modal open onClose={onClose} title={editing ? 'Editar entregador' : 'Novo entregador'}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        className="space-y-3"
      >
        <div>
          <label htmlFor="c-name" className="label">
            Nome
          </label>
          <input id="c-name" required value={name} onChange={(e) => setName(e.target.value)} className="field" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="c-phone" className="label">
              Celular (WhatsApp)
            </label>
            <input id="c-phone" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className="field" placeholder="51 99999-0000" />
          </div>
          <div>
            <label htmlFor="c-vehicle" className="label">
              Veículo e placa
            </label>
            <input id="c-vehicle" value={vehicle} onChange={(e) => setVehicle(e.target.value)} className="field" placeholder="Moto · ABC-1D23" />
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm text-ink">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="h-4 w-4 accent-amber-500" />
          Ativo (desligado, o link para de funcionar)
        </label>
        <p className="text-xs text-ink-muted">O cliente vê o primeiro nome e o veículo, e pode ligar para o entregador só enquanto o pedido está a caminho.</p>
        {save.error && (
          <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger" role="alert">
            {save.error.message}
          </p>
        )}
        <button type="submit" disabled={save.isPending} className="btn-primary w-full">
          {save.isPending ? 'Salvando…' : editing ? 'Salvar' : 'Cadastrar e gerar link'}
        </button>
      </form>
    </Modal>
  );
}

function LinkModal({ link, onClose }: { link: { name: string; phone: string | null; token: string } | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  if (!link) return null;
  const url = linkFor(link.token);
  const phone = link.phone?.replace(/\D/g, '').replace(/^55/, '');
  const message = `Oi ${link.name.split(' ')[0]}! Este é o seu link de entregas do Studio 85: ${url}\nDeixe aberto no celular durante as entregas.`;
  return (
    <Modal open onClose={onClose} title={`Link de ${link.name}`} description="Copie agora: por segurança, este link só aparece uma vez (dá para gerar outro depois).">
      <div className="space-y-3">
        <div className="flex gap-2">
          <label htmlFor="courier-link" className="sr-only">
            Link do entregador
          </label>
          <input id="courier-link" readOnly value={url} onFocus={(e) => e.target.select()} className="field min-w-0 flex-1 font-mono text-xs" />
          <button
            type="button"
            onClick={async () => {
              await navigator.clipboard?.writeText(url).catch(() => undefined);
              setCopied(true);
            }}
            className="btn-secondary px-3"
          >
            <Copy className="h-4 w-4" aria-hidden="true" />
            {copied ? 'Copiado' : 'Copiar'}
          </button>
        </div>
        <a
          href={phone ? `https://wa.me/55${phone}?text=${encodeURIComponent(message)}` : `https://wa.me/?text=${encodeURIComponent(message)}`}
          target="_blank"
          rel="noreferrer"
          className="btn-primary w-full"
        >
          <MessageCircle className="h-4 w-4" aria-hidden="true" />
          Enviar pelo WhatsApp
        </a>
        <p className="flex items-start gap-1.5 text-xs text-ink-muted">
          <Link2 className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
          Quem tiver este link vê as entregas do {link.name.split(' ')[0]}. Se perder o celular, gere um link novo.
        </p>
      </div>
    </Modal>
  );
}

interface Pricing {
  bands: { upToKm: number; feeCents: number }[];
  beyondFeeCents: number;
  maxKm: number | null;
  storeLocationIsDefault: boolean;
}

interface CepCheck {
  found: boolean;
  located: boolean;
  served: boolean;
  distanceKm: number | null;
  maxKm: number | null;
  address: { neighborhood: string | null; street: string | null } | null;
  zone: { name: string; feeCents: number; etaMinMinutes: number; etaMaxMinutes: number } | null;
}

const moneyText = (c: number) => (c / 100).toFixed(2).replace('.', ',');
const kmText = (km: number) => String(km).replace('.', ',');
const toCents = (v: string) => Math.round(Number(v.replace(/\./g, '').replace(',', '.') || '0') * 100);
const toKm = (v: string) => Number(v.replace(',', '.'));

/** Valor da tele pela distância de rua: faixas, valor acima da última, distância máxima e um teste por CEP */
function DeliveryPricingSection() {
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: ['admin', 'store', 'delivery-pricing'], queryFn: () => api<Pricing>('/admin/store/delivery-pricing') });
  const [bands, setBands] = useState<{ km: string; fee: string }[] | null>(null);
  const [beyond, setBeyond] = useState('');
  const [maxKm, setMaxKm] = useState('');
  const [saved, setSaved] = useState<string | null>(null);
  if (data && bands === null) {
    setBands(data.bands.map((b) => ({ km: kmText(b.upToKm), fee: moneyText(b.feeCents) })));
    setBeyond(moneyText(data.beyondFeeCents));
    setMaxKm(data.maxKm != null ? kmText(data.maxKm) : '');
  }
  const save = useMutation({
    mutationFn: () =>
      api<{ message: string }>('/admin/store/delivery-pricing', {
        method: 'PUT',
        body: {
          bands: (bands ?? []).map((b) => ({ upToKm: toKm(b.km), feeCents: toCents(b.fee) })),
          beyondFeeCents: toCents(beyond),
          maxKm: maxKm.trim() ? toKm(maxKm) : null,
        },
      }),
    onSuccess: (res) => {
      setSaved(res.message);
      queryClient.invalidateQueries({ queryKey: ['admin', 'store'] });
      queryClient.invalidateQueries({ queryKey: ['store', 'info'] });
    },
  });
  const setBand = (i: number, patch: Partial<{ km: string; fee: string }>) => {
    setSaved(null);
    setBands((all) => (all ?? []).map((b, j) => (j === i ? { ...b, ...patch } : b)));
  };
  const lastKm = bands?.length ? bands[bands.length - 1].km || '…' : '…';

  return (
    <section className="space-y-3" aria-labelledby="tele">
      <div>
        <h2 id="tele" className="flex items-center gap-2 text-lg font-bold text-ink">
          <MapPinned className="h-5 w-5 text-accent-text" aria-hidden="true" />
          Valor da tele
        </h2>
        <p className="text-sm text-ink-muted">Pela distância de rua entre a loja e o endereço do cliente, calculada no mapa gratuito do OpenStreetMap.</p>
      </div>

      {data?.storeLocationIsDefault && (
        <p className="rounded-xl border border-line-strong bg-subtle p-3 text-xs text-ink">
          A distância parte da Rua Amapá, 16. Para ficar exato, marque a posição da loja em{' '}
          <Link to="/admin/loja/ajustes" className="font-bold text-accent-text underline">
            Ajustes
          </Link>{' '}
          (pelo celular, dentro da loja).
        </p>
      )}

      {bands && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
          className="card space-y-4 p-4 sm:p-5"
        >
          <ul className="space-y-2">
            {bands.map((b, i) => (
              <li key={i} className="flex flex-wrap items-end gap-2">
                <div className="w-28">
                  <label htmlFor={`band-km-${i}`} className="label">
                    Até (km)
                  </label>
                  <input id={`band-km-${i}`} inputMode="decimal" required value={b.km} onChange={(e) => setBand(i, { km: e.target.value })} className="field font-mono" />
                </div>
                <div className="w-32">
                  <label htmlFor={`band-fee-${i}`} className="label">
                    Tele (R$)
                  </label>
                  <input id={`band-fee-${i}`} inputMode="decimal" required value={b.fee} onChange={(e) => setBand(i, { fee: e.target.value })} className="field font-mono" />
                </div>
                {bands.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSaved(null);
                      setBands(bands.filter((_, j) => j !== i));
                    }}
                    className="btn-secondary px-2.5 py-2.5"
                    aria-label={`Tirar a faixa de até ${b.km || '?'} km`}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </li>
            ))}
          </ul>
          {bands.length < 5 && (
            <button
              type="button"
              onClick={() => {
                setSaved(null);
                const last = toKm(bands[bands.length - 1]?.km || '0') || 0;
                setBands([...bands, { km: kmText(last + 2), fee: beyond || '' }]);
              }}
              className="btn-secondary px-3 py-2 text-xs"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Mais uma faixa
            </button>
          )}
          <div className="flex flex-wrap items-end gap-3 border-t border-line pt-4">
            <div className="w-44">
              <label htmlFor="band-beyond" className="label">
                Acima de {lastKm} km (R$)
              </label>
              <input
                id="band-beyond"
                inputMode="decimal"
                required
                value={beyond}
                onChange={(e) => {
                  setSaved(null);
                  setBeyond(e.target.value);
                }}
                className="field font-mono"
              />
            </div>
            <div className="w-44">
              <label htmlFor="band-max" className="label">
                Entregar até (km)
              </label>
              <input
                id="band-max"
                inputMode="decimal"
                value={maxKm}
                onChange={(e) => {
                  setSaved(null);
                  setMaxKm(e.target.value);
                }}
                placeholder="sem limite"
                className="field font-mono"
              />
            </div>
          </div>
          <p className="text-xs text-ink-muted">“Entregar até” vazio entrega em qualquer distância. Com um limite, quem mora mais longe só pode retirar na loja.</p>
          {save.error && (
            <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger" role="alert">
              {save.error.message}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={save.isPending} className="btn-primary">
              <Save className="h-4 w-4" aria-hidden="true" />
              {save.isPending ? 'Salvando…' : 'Salvar valores'}
            </button>
            {saved && (
              <p className="text-sm font-semibold text-success" role="status">
                {saved}
              </p>
            )}
          </div>
        </form>
      )}

      <CepSimulator />
    </section>
  );
}

/** Teste rápido: quanto sai a tele para um CEP (com os valores salvos) */
function CepSimulator() {
  const [cep, setCep] = useState('');
  const check = useMutation({ mutationFn: (digits: string) => api<CepCheck>(`/store/cep/${digits}`) });
  const r = check.data;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const digits = cep.replace(/\D/g, '');
        if (digits.length === 8) check.mutate(digits);
      }}
      className="card space-y-2 p-4"
    >
      <label htmlFor="sim-cep" className="text-sm font-bold text-ink">
        Testar um CEP
      </label>
      <div className="flex max-w-sm gap-2">
        <input
          id="sim-cep"
          inputMode="numeric"
          value={cep}
          onChange={(e) => {
            const d = e.target.value.replace(/\D/g, '').slice(0, 8);
            setCep(d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d);
          }}
          placeholder="00000-000"
          className="field min-w-0 flex-1 font-mono"
        />
        <button type="submit" disabled={check.isPending || cep.replace(/\D/g, '').length !== 8} className="btn-secondary">
          {check.isPending ? 'Calculando…' : 'Calcular'}
        </button>
      </div>
      <div aria-live="polite" className="text-sm">
        {check.error && <p className="text-danger">{check.error.message}</p>}
        {r && !r.found && <p className="text-danger">CEP não encontrado.</p>}
        {r?.found && !r.located && <p className="text-ink-muted">O mapa não achou a posição desse CEP agora. Na sacola, o cálculo usa o endereço completo.</p>}
        {r?.found && r.served && r.zone && (
          <p className="text-ink">
            <strong>{r.zone.name}</strong> de rua até {r.address?.street ?? 'o CEP'}
            {r.address?.neighborhood ? ` (${r.address.neighborhood})` : ''}: tele de <strong>{formatPrice(r.zone.feeCents)}</strong> · {minutesRange(r.zone.etaMinMinutes, r.zone.etaMaxMinutes)}
          </p>
        )}
        {r?.found && r.located && !r.served && (
          <p className="text-warning">{r.distanceKm != null ? `${kmText(r.distanceKm)} km: passa da distância máxima de entrega.` : 'A entrega está desligada em Ajustes.'}</p>
        )}
      </div>
    </form>
  );
}
