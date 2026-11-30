import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Pencil, Trash2, Link2, Copy, MessageCircle, Bike, MapPinned, RefreshCw } from 'lucide-react';
import { api } from '../../lib/api';
import { formatPrice } from '../../lib/format';
import { minutesRange } from '../../lib/store';
import { Modal } from '../../components/Modal';

interface Zone {
  id: string;
  name: string;
  neighborhoods: string[];
  feeCents: number;
  etaMinMinutes: number;
  etaMaxMinutes: number;
  isActive: boolean;
}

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

/** Entregas: áreas por bairro (taxa e tempo) e entregadores (cada um com o seu link, sem app) */
export default function AdminStoreDeliveryPage() {
  const [zoneEdit, setZoneEdit] = useState<Zone | 'new' | null>(null);
  const [courierEdit, setCourierEdit] = useState<Courier | 'new' | null>(null);
  const [link, setLink] = useState<{ name: string; phone: string | null; token: string } | null>(null);
  const queryClient = useQueryClient();
  const { data: zones = [] } = useQuery({ queryKey: ['admin', 'store', 'zones'], queryFn: () => api<Zone[]>('/admin/store/zones') });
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

      <section className="space-y-3" aria-labelledby="areas">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 id="areas" className="flex items-center gap-2 text-lg font-bold text-ink">
              <MapPinned className="h-5 w-5 text-accent-text" aria-hidden="true" />
              Áreas de entrega
            </h2>
            <p className="text-sm text-ink-muted">O cliente vê a taxa e o tempo pelo bairro do endereço. Bairro fora das áreas não recebe entrega (pode retirar).</p>
          </div>
          <button type="button" onClick={() => setZoneEdit('new')} className="btn-primary">
            <Plus className="h-4 w-4" aria-hidden="true" />
            Nova área
          </button>
        </div>
        <ul className="grid gap-3 md:grid-cols-2">
          {zones.map((z) => (
            <li key={z.id} className={`card space-y-2 p-4 ${z.isActive ? '' : 'opacity-60'}`}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-bold text-ink">{z.name}</p>
                  <p className="text-sm text-ink-muted">
                    {formatPrice(z.feeCents)} · {minutesRange(z.etaMinMinutes, z.etaMaxMinutes)} {z.isActive ? '' : '· desligada'}
                  </p>
                </div>
                <button type="button" onClick={() => setZoneEdit(z)} className="btn-secondary px-2.5 py-1.5 text-xs" aria-label={`Editar ${z.name}`}>
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  Editar
                </button>
              </div>
              <div className="flex flex-wrap gap-1">
                {z.neighborhoods.map((n) => (
                  <span key={n} className="rounded-full bg-subtle px-2 py-0.5 text-xs text-ink">
                    {n}
                  </span>
                ))}
              </div>
            </li>
          ))}
        </ul>
        {zones.length === 0 && <p className="card p-6 text-center text-sm text-ink-muted">Nenhuma área ainda: sem área, a loja só aceita retirada.</p>}
      </section>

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

      <ZoneForm zone={zoneEdit} onClose={() => setZoneEdit(null)} />
      <CourierForm courier={courierEdit} onClose={() => setCourierEdit(null)} onCreated={(c) => setLink(c)} />
      <LinkModal link={link} onClose={() => setLink(null)} />
    </div>
  );
}

function ZoneForm({ zone, onClose }: { zone: Zone | 'new' | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const editing = zone && zone !== 'new' ? zone : null;
  const [name, setName] = useState('');
  const [neighborhoods, setNeighborhoods] = useState('');
  const [fee, setFee] = useState('');
  const [min, setMin] = useState('20');
  const [max, setMax] = useState('40');
  const [active, setActive] = useState(true);
  const [loaded, setLoaded] = useState<string | null>(null);
  const key = zone === 'new' ? 'new' : zone?.id ?? null;
  if (key !== loaded) {
    setLoaded(key);
    setName(editing?.name ?? '');
    setNeighborhoods(editing?.neighborhoods.join(', ') ?? '');
    setFee(editing ? (editing.feeCents / 100).toFixed(2).replace('.', ',') : '');
    setMin(String(editing?.etaMinMinutes ?? 20));
    setMax(String(editing?.etaMaxMinutes ?? 40));
    setActive(editing?.isActive ?? true);
  }
  const done = () => {
    queryClient.invalidateQueries({ queryKey: ['admin', 'store'] });
    queryClient.invalidateQueries({ queryKey: ['store', 'info'] });
    onClose();
  };
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name,
        neighborhoods: neighborhoods.split(/[,\n;]/).map((n) => n.trim()).filter(Boolean),
        feeCents: Math.round(Number(fee.replace(/\./g, '').replace(',', '.') || '0') * 100),
        etaMinMinutes: Number(min),
        etaMaxMinutes: Number(max),
        isActive: active,
      };
      return editing ? api(`/admin/store/zones/${editing.id}`, { method: 'PUT', body }) : api('/admin/store/zones', { method: 'POST', body });
    },
    onSuccess: done,
  });
  const remove = useMutation({ mutationFn: () => api(`/admin/store/zones/${editing!.id}`, { method: 'DELETE' }), onSuccess: done });
  if (!zone) return null;
  return (
    <Modal open onClose={onClose} title={editing ? 'Editar área' : 'Nova área de entrega'}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        className="space-y-3"
      >
        <div>
          <label htmlFor="z-name" className="label">
            Nome da área
          </label>
          <input id="z-name" required value={name} onChange={(e) => setName(e.target.value)} className="field" placeholder="Ex.: Zona sul próxima" />
        </div>
        <div>
          <label htmlFor="z-n" className="label">
            Bairros (separados por vírgula)
          </label>
          <textarea id="z-n" required rows={3} value={neighborhoods} onChange={(e) => setNeighborhoods(e.target.value)} className="field" placeholder="Cavalhada, Nonoai, Cristal" />
          <p className="mt-1 text-xs text-ink-muted">Escreva como aparece no CEP; acentos e maiúsculas não importam.</p>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <div>
            <label htmlFor="z-fee" className="label">
              Taxa (R$)
            </label>
            <input id="z-fee" inputMode="decimal" required value={fee} onChange={(e) => setFee(e.target.value)} className="field font-mono" placeholder="5,00" />
          </div>
          <div>
            <label htmlFor="z-min" className="label">
              Tempo mín.
            </label>
            <input id="z-min" type="number" min={5} required value={min} onChange={(e) => setMin(e.target.value)} className="field" />
          </div>
          <div>
            <label htmlFor="z-max" className="label">
              Tempo máx.
            </label>
            <input id="z-max" type="number" min={5} required value={max} onChange={(e) => setMax(e.target.value)} className="field" />
          </div>
        </div>
        <p className="text-xs text-ink-muted">O cliente vê o tempo de separação (em Ajustes) somado a este tempo de trajeto.</p>
        <label className="flex items-center gap-2 text-sm text-ink">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="h-4 w-4 accent-amber-500" />
          Área ligada
        </label>
        {(save.error || remove.error) && (
          <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger" role="alert">
            {(save.error || remove.error)!.message}
          </p>
        )}
        <div className="flex justify-between gap-2">
          {editing ? (
            <button type="button" onClick={() => window.confirm(`Apagar a área ${editing.name}?`) && remove.mutate()} className="btn-danger">
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Apagar
            </button>
          ) : (
            <span />
          )}
          <button type="submit" disabled={save.isPending} className="btn-primary">
            {save.isPending ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      </form>
    </Modal>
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
