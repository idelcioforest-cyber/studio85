import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Pencil, Ticket, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { formatPrice } from '../../lib/format';
import { Modal } from '../../components/Modal';

interface Coupon {
  id: string;
  code: string;
  description: string | null;
  discountType: 'PERCENTAGE' | 'FIXED_AMOUNT';
  discountValue: number;
  freeDelivery: boolean;
  minOrderCents: number;
  maxDiscountCents: number | null;
  maxRedemptionsGlobal: number | null;
  maxRedemptionsPerUser: number;
  firstOrderOnly: boolean;
  startsAt: string | null;
  endsAt: string | null;
  isActive: boolean;
  state: 'ACTIVE' | 'SCHEDULED' | 'EXPIRED' | 'OFF';
  used: number;
  discountGivenCents: number;
}

const STATE: Record<Coupon['state'], { label: string; tone: string }> = {
  ACTIVE: { label: 'Valendo', tone: 'bg-success/10 text-success' },
  SCHEDULED: { label: 'Agendado', tone: 'bg-info/15 text-info' },
  EXPIRED: { label: 'Expirado', tone: 'bg-subtle text-ink-muted' },
  OFF: { label: 'Desligado', tone: 'bg-subtle text-ink-muted' },
};

const describe = (c: Coupon) =>
  [
    c.discountValue > 0 ? (c.discountType === 'PERCENTAGE' ? `${c.discountValue}% de desconto${c.maxDiscountCents ? ` (até ${formatPrice(c.maxDiscountCents)})` : ''}` : `${formatPrice(c.discountValue)} de desconto`) : null,
    c.freeDelivery ? 'entrega grátis' : null,
  ]
    .filter(Boolean)
    .join(' + ');

/** Cupons da conveniência */
export default function AdminStoreCouponsPage() {
  const [editing, setEditing] = useState<Coupon | 'new' | null>(null);
  const { data: coupons = [], isLoading } = useQuery({ queryKey: ['admin', 'store', 'coupons'], queryFn: () => api<Coupon[]>('/admin/store/coupons') });
  return (
    <div className="animate-fadeIn space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">Conveniência</p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">Cupons</h1>
          <p className="mt-1 text-sm text-ink-muted">O cliente digita o código na sacola. Dá para limitar por valor mínimo, datas, usos e primeiro pedido.</p>
        </div>
        <button type="button" onClick={() => setEditing('new')} className="btn-primary">
          <Plus className="h-4 w-4" aria-hidden="true" />
          Novo cupom
        </button>
      </header>
      {isLoading && <p className="py-10 text-center text-sm text-ink-muted">Carregando…</p>}
      <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {coupons.map((c) => (
          <li key={c.id} className="card relative overflow-hidden p-4">
            <div aria-hidden="true" className="absolute -right-6 -top-6 h-20 w-20 rounded-full bg-accent/10" />
            <div className="relative space-y-2">
              <div className="flex items-start justify-between gap-2">
                <p className="inline-flex items-center gap-2 font-mono text-lg font-black text-ink">
                  <Ticket className="h-5 w-5 text-accent-text" aria-hidden="true" />
                  {c.code}
                </p>
                <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${STATE[c.state].tone}`}>{STATE[c.state].label}</span>
              </div>
              <p className="text-sm font-semibold text-ink">{describe(c)}</p>
              {c.description && <p className="text-xs text-ink-muted">{c.description}</p>}
              <p className="text-xs text-ink-muted">
                {[
                  c.minOrderCents ? `pedido a partir de ${formatPrice(c.minOrderCents)}` : null,
                  c.firstOrderOnly ? 'só no primeiro pedido' : null,
                  `${c.maxRedemptionsPerUser}× por cliente`,
                  c.maxRedemptionsGlobal ? `${c.maxRedemptionsGlobal} usos no total` : null,
                  c.endsAt ? `até ${c.endsAt.split('-').reverse().join('/')}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <div className="flex items-center justify-between gap-2 border-t border-line pt-2">
                <p className="text-xs text-ink">
                  <strong>{c.used}</strong> usos · {formatPrice(c.discountGivenCents)} em desconto
                </p>
                <button type="button" onClick={() => setEditing(c)} className="btn-secondary px-2.5 py-1.5 text-xs" aria-label={`Editar ${c.code}`}>
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  Editar
                </button>
              </div>
            </div>
          </li>
        ))}
      </ul>
      {!isLoading && coupons.length === 0 && <p className="card p-10 text-center text-sm text-ink-muted">Nenhum cupom ainda.</p>}
      <CouponForm coupon={editing} onClose={() => setEditing(null)} />
    </div>
  );
}

function CouponForm({ coupon, onClose }: { coupon: Coupon | 'new' | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const editing = coupon && coupon !== 'new' ? coupon : null;
  const blank = {
    code: '',
    description: '',
    discountType: 'PERCENTAGE' as Coupon['discountType'],
    value: '10',
    freeDelivery: false,
    minOrder: '',
    maxDiscount: '',
    maxGlobal: '',
    maxPerUser: '1',
    firstOrderOnly: false,
    startsAt: '',
    endsAt: '',
    isActive: true,
  };
  const [f, setF] = useState(blank);
  const [loaded, setLoaded] = useState<string | null>(null);
  const key = coupon === 'new' ? 'new' : coupon?.id ?? null;
  const money = (c: number | null) => (c ? (c / 100).toFixed(2).replace('.', ',') : '');
  if (key !== loaded) {
    setLoaded(key);
    setF(
      editing
        ? {
            code: editing.code,
            description: editing.description ?? '',
            discountType: editing.discountType,
            value: editing.discountType === 'PERCENTAGE' ? String(editing.discountValue) : money(editing.discountValue),
            freeDelivery: editing.freeDelivery,
            minOrder: money(editing.minOrderCents),
            maxDiscount: money(editing.maxDiscountCents),
            maxGlobal: editing.maxRedemptionsGlobal ? String(editing.maxRedemptionsGlobal) : '',
            maxPerUser: String(editing.maxRedemptionsPerUser),
            firstOrderOnly: editing.firstOrderOnly,
            startsAt: editing.startsAt ?? '',
            endsAt: editing.endsAt ?? '',
            isActive: editing.isActive,
          }
        : blank,
    );
  }
  const cents = (v: string) => Math.round(Number(v.replace(/\./g, '').replace(',', '.') || '0') * 100);
  const done = () => {
    queryClient.invalidateQueries({ queryKey: ['admin', 'store'] });
    onClose();
  };
  const save = useMutation({
    mutationFn: () => {
      const body = {
        code: f.code,
        description: f.description || null,
        discountType: f.discountType,
        discountValue: f.discountType === 'PERCENTAGE' ? Number(f.value) || 0 : cents(f.value),
        freeDelivery: f.freeDelivery,
        minOrderCents: cents(f.minOrder),
        maxDiscountCents: f.maxDiscount ? cents(f.maxDiscount) : null,
        maxRedemptionsGlobal: f.maxGlobal ? Number(f.maxGlobal) : null,
        maxRedemptionsPerUser: Number(f.maxPerUser) || 1,
        firstOrderOnly: f.firstOrderOnly,
        startsAt: f.startsAt || null,
        endsAt: f.endsAt || null,
        isActive: f.isActive,
      };
      return editing ? api(`/admin/store/coupons/${editing.id}`, { method: 'PUT', body }) : api('/admin/store/coupons', { method: 'POST', body });
    },
    onSuccess: done,
  });
  const remove = useMutation({ mutationFn: () => api(`/admin/store/coupons/${editing!.id}`, { method: 'DELETE' }), onSuccess: done });
  if (!coupon) return null;
  const set = (k: keyof typeof blank) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const check = (k: keyof typeof blank) => (e: React.ChangeEvent<HTMLInputElement>) => setF((x) => ({ ...x, [k]: e.target.checked }));
  return (
    <Modal open onClose={onClose} title={editing ? `Cupom ${editing.code}` : 'Novo cupom'} size="lg">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        className="space-y-3"
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="cp-code" className="label">
              Código
            </label>
            <input id="cp-code" required value={f.code} onChange={(e) => setF((x) => ({ ...x, code: e.target.value.toUpperCase().replace(/\s/g, '') }))} className="field font-mono uppercase" placeholder="BEMVINDO10" />
          </div>
          <div>
            <label htmlFor="cp-desc" className="label">
              Descrição (só a equipe vê)
            </label>
            <input id="cp-desc" value={f.description} onChange={set('description')} className="field" />
          </div>
          <div>
            <label htmlFor="cp-type" className="label">
              Tipo de desconto
            </label>
            <select id="cp-type" value={f.discountType} onChange={set('discountType')} className="field">
              <option value="PERCENTAGE">Percentual (%)</option>
              <option value="FIXED_AMOUNT">Valor fixo (R$)</option>
            </select>
          </div>
          <div>
            <label htmlFor="cp-value" className="label">
              {f.discountType === 'PERCENTAGE' ? 'Desconto (%)' : 'Desconto (R$)'} <span className="font-normal text-ink-muted">(0 = só entrega grátis)</span>
            </label>
            <input id="cp-value" inputMode="decimal" value={f.value} onChange={set('value')} className="field font-mono" />
          </div>
          <div>
            <label htmlFor="cp-min" className="label">
              Pedido mínimo (R$)
            </label>
            <input id="cp-min" inputMode="decimal" value={f.minOrder} onChange={set('minOrder')} className="field font-mono" placeholder="sem mínimo" />
          </div>
          {f.discountType === 'PERCENTAGE' && (
            <div>
              <label htmlFor="cp-maxd" className="label">
                Desconto máximo (R$)
              </label>
              <input id="cp-maxd" inputMode="decimal" value={f.maxDiscount} onChange={set('maxDiscount')} className="field font-mono" placeholder="sem teto" />
            </div>
          )}
          <div>
            <label htmlFor="cp-start" className="label">
              Começa em
            </label>
            <input id="cp-start" type="date" value={f.startsAt} onChange={set('startsAt')} className="field" />
          </div>
          <div>
            <label htmlFor="cp-end" className="label">
              Vale até (inclusive)
            </label>
            <input id="cp-end" type="date" value={f.endsAt} onChange={set('endsAt')} className="field" />
          </div>
          <div>
            <label htmlFor="cp-global" className="label">
              Usos no total
            </label>
            <input id="cp-global" type="number" min={1} value={f.maxGlobal} onChange={set('maxGlobal')} className="field" placeholder="sem limite" />
          </div>
          <div>
            <label htmlFor="cp-user" className="label">
              Usos por cliente
            </label>
            <input id="cp-user" type="number" min={1} value={f.maxPerUser} onChange={set('maxPerUser')} className="field" />
          </div>
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="flex items-center gap-2 text-sm text-ink">
            <input type="checkbox" checked={f.freeDelivery} onChange={check('freeDelivery')} className="h-4 w-4 accent-amber-500" />
            Entrega grátis
          </label>
          <label className="flex items-center gap-2 text-sm text-ink">
            <input type="checkbox" checked={f.firstOrderOnly} onChange={check('firstOrderOnly')} className="h-4 w-4 accent-amber-500" />
            Só no primeiro pedido
          </label>
          <label className="flex items-center gap-2 text-sm text-ink">
            <input type="checkbox" checked={f.isActive} onChange={check('isActive')} className="h-4 w-4 accent-amber-500" />
            Ligado
          </label>
        </div>
        {(save.error || remove.error) && (
          <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger" role="alert">
            {(save.error || remove.error)!.message}
          </p>
        )}
        <div className="flex justify-between gap-2">
          {editing ? (
            <button type="button" onClick={() => window.confirm(`Excluir o cupom ${editing.code}?`) && remove.mutate()} className="btn-danger">
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Excluir
            </button>
          ) : (
            <span />
          )}
          <button type="submit" disabled={save.isPending} className="btn-primary">
            {save.isPending ? 'Salvando…' : 'Salvar cupom'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
