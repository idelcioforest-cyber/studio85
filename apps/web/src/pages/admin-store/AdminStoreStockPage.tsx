import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PackagePlus, PackageMinus, ClipboardCheck, AlertTriangle, Boxes, Wallet } from 'lucide-react';
import { STORE_LOW_STOCK_UNITS } from '@autowash/shared';
import { api } from '../../lib/api';
import { formatPrice, formatDateTime } from '../../lib/format';
import { useAuth } from '../../context/AuthContext';

interface StockProduct {
  id: string;
  name: string;
  unitLabel: string | null;
  stockQty: number;
  trackStock: boolean;
  costCents: number | null;
  isActive: boolean;
  lowStock: boolean;
  sold30d: number;
}

interface Movement {
  id: string;
  productName: string;
  unitLabel: string | null;
  type: 'PURCHASE' | 'SALE' | 'CANCEL' | 'ADJUSTMENT' | 'LOSS';
  quantity: number;
  balanceAfter: number;
  unitCostCents: number | null;
  reason: string | null;
  orderCode: string | null;
  by: string;
  createdAt: string;
}

interface Stock {
  // Funcionário recebe só as quantidades (o valor pelo custo fica com o dono)
  summary: { valueCents: number | null; units: number; low: number; out: number; missingCost: number | null };
  movements: Movement[];
}

const TYPE: Record<Movement['type'], { label: string; tone: string }> = {
  PURCHASE: { label: 'Entrada', tone: 'bg-success/10 text-success' },
  SALE: { label: 'Venda', tone: 'bg-info/15 text-info' },
  CANCEL: { label: 'Devolução', tone: 'bg-subtle text-ink' },
  ADJUSTMENT: { label: 'Contagem', tone: 'bg-accent/20 text-accent-text' },
  LOSS: { label: 'Perda', tone: 'bg-danger/10 text-danger' },
};
const LOSS_REASONS = ['Vencido', 'Avariado / quebrado', 'Furto', 'Consumo interno'];

/** Estoque da conveniência: entradas, perdas e contagens com motivo e histórico; o que precisa comprar */
export default function AdminStoreStockPage() {
  const queryClient = useQueryClient();
  const { isAdmin } = useAuth();
  const [type, setType] = useState<'PURCHASE' | 'LOSS' | 'ADJUSTMENT'>('PURCHASE');
  const [productId, setProductId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [cost, setCost] = useState('');
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const { data: products = [] } = useQuery({ queryKey: ['admin', 'store', 'products'], queryFn: () => api<StockProduct[]>('/admin/store/products') });
  const { data: stock } = useQuery({ queryKey: ['admin', 'store', 'stock'], queryFn: () => api<Stock>('/admin/store/stock') });
  const product = products.find((p) => p.id === productId);
  // Veio do "Lançar estoque" de um produto: abre a entrada já com ele escolhido
  const [params, setParams] = useSearchParams();
  const wanted = params.get('produto');
  useEffect(() => {
    if (!wanted || products.length === 0) return;
    if (products.some((p) => p.id === wanted)) {
      setType('PURCHASE');
      setProductId(wanted);
      setMessage(null);
      document.getElementById('st-qty')?.focus();
    }
    setParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, products.length]);
  const toBuy = useMemo(() => products.filter((p) => p.trackStock && p.isActive && p.stockQty <= STORE_LOW_STOCK_UNITS).sort((a, b) => a.stockQty - b.stockQty), [products]);

  const save = useMutation({
    mutationFn: () =>
      api<{ message: string }>('/admin/store/stock', {
        method: 'POST',
        body: {
          productId,
          type,
          quantity: Number(quantity) || 0,
          unitCostCents: isAdmin && type === 'PURCHASE' && cost ? Math.round(Number(cost.replace(/\./g, '').replace(',', '.')) * 100) : null,
          reason: reason || null,
        },
      }),
    onSuccess: (res) => {
      setMessage(res.message);
      setQuantity('');
      setCost('');
      setReason('');
      queryClient.invalidateQueries({ queryKey: ['admin', 'store'] });
      queryClient.invalidateQueries({ queryKey: ['store', 'catalog'] });
    },
  });

  return (
    <div className="animate-fadeIn space-y-5">
      <header>
        <p className="eyebrow">Conveniência</p>
        <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">Estoque</h1>
      </header>

      {stock && (
        <dl className={`grid grid-cols-2 gap-3 ${stock.summary.valueCents != null ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}>
          {stock.summary.valueCents != null && (
            <Tile icon={Wallet} label="Valor em estoque" value={formatPrice(stock.summary.valueCents)} hint={stock.summary.missingCost ? `${stock.summary.missingCost} produtos sem custo` : 'pelo custo'} />
          )}
          <Tile icon={Boxes} label="Unidades" value={String(stock.summary.units)} />
          <Tile icon={AlertTriangle} label={`Com ${STORE_LOW_STOCK_UNITS} ou menos`} value={String(stock.summary.low)} tone={stock.summary.low ? 'text-warning' : undefined} />
          <Tile icon={AlertTriangle} label="Esgotados" value={String(stock.summary.out)} tone={stock.summary.out ? 'text-danger' : undefined} />
        </dl>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className="card space-y-4 p-5" aria-labelledby="lancar">
          <h2 id="lancar" className="font-bold text-ink">
            Lançar no estoque
          </h2>
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-subtle p-1" role="radiogroup" aria-label="Tipo de lançamento">
            {(
              [
                ['PURCHASE', 'Entrada', PackagePlus],
                ['LOSS', 'Perda', PackageMinus],
                ['ADJUSTMENT', 'Contagem', ClipboardCheck],
              ] as const
            ).map(([k, l, Icon]) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={type === k}
                onClick={() => {
                  setType(k);
                  setReason('');
                  setMessage(null);
                }}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-sm font-semibold ${type === k ? 'bg-surface text-ink shadow-sm' : 'text-ink-muted'}`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                {l}
              </button>
            ))}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setMessage(null);
              save.mutate();
            }}
            className="space-y-3"
          >
            <div>
              <label htmlFor="st-product" className="label">
                Produto
              </label>
              <select id="st-product" required value={productId} onChange={(e) => setProductId(e.target.value)} className="field">
                <option value="">Escolha o produto</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.unitLabel ? ` · ${p.unitLabel}` : ''} ({p.trackStock ? `${p.stockQty} em estoque` : 'sem controle'})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="st-qty" className="label">
                  {type === 'ADJUSTMENT' ? 'Quantidade contada' : 'Quantidade'}
                </label>
                <input id="st-qty" type="number" min={type === 'ADJUSTMENT' ? 0 : 1} required value={quantity} onChange={(e) => setQuantity(e.target.value)} className="field" />
              </div>
              {isAdmin && type === 'PURCHASE' && (
                <div>
                  <label htmlFor="st-cost" className="label">
                    Custo por unidade <span className="font-normal text-ink-muted">(opcional)</span>
                  </label>
                  <div className="relative">
                    <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-ink-muted">R$</span>
                    <input id="st-cost" inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} className="field pl-8 font-mono" placeholder={product?.costCents ? (product.costCents / 100).toFixed(2).replace('.', ',') : '0,00'} />
                  </div>
                </div>
              )}
            </div>
            {type === 'LOSS' ? (
              <fieldset className="space-y-1.5">
                <legend className="label">Motivo</legend>
                <div className="grid grid-cols-2 gap-1.5">
                  {LOSS_REASONS.map((r) => (
                    <label key={r} className="flex items-center gap-2 text-sm text-ink">
                      <input type="radio" name="loss" checked={reason === r} onChange={() => setReason(r)} className="h-4 w-4 accent-amber-500" />
                      {r}
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : (
              <div>
                <label htmlFor="st-reason" className="label">
                  Observação <span className="font-normal text-ink-muted">(opcional)</span>
                </label>
                <input id="st-reason" value={reason} onChange={(e) => setReason(e.target.value)} className="field" placeholder={type === 'PURCHASE' ? 'Ex.: nota 1234 do distribuidor' : 'Ex.: contagem de sexta'} />
              </div>
            )}
            {product && quantity && (
              <p className="text-xs text-ink-muted">
                Estoque de {product.name}: {product.stockQty} →{' '}
                <strong className="text-ink">
                  {type === 'PURCHASE' ? product.stockQty + Number(quantity) : type === 'LOSS' ? product.stockQty - Number(quantity) : Number(quantity)}
                </strong>
              </p>
            )}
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
            <button type="submit" disabled={save.isPending || !productId || (type === 'LOSS' && !reason)} className="btn-primary w-full">
              {save.isPending ? 'Lançando…' : type === 'PURCHASE' ? 'Lançar entrada' : type === 'LOSS' ? 'Lançar perda' : 'Salvar contagem'}
            </button>
          </form>
        </section>

        <section className="card space-y-3 p-5" aria-labelledby="comprar">
          <h2 id="comprar" className="font-bold text-ink">
            Lista de compras
          </h2>
          <p className="text-xs text-ink-muted">
            Produtos com {STORE_LOW_STOCK_UNITS} unidades ou menos, com o que vendeu nos últimos 30 dias para ajudar a decidir quanto comprar.
          </p>
          {toBuy.length === 0 ? (
            <p className="text-sm text-success">Nenhum produto com {STORE_LOW_STOCK_UNITS} unidades ou menos.</p>
          ) : (
            <ul className="divide-y divide-line">
              {toBuy.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-ink">{p.name}</span>
                    <span className="block text-xs text-ink-muted">
                      {p.unitLabel ? `${p.unitLabel} · ` : ''}vendeu {p.sold30d} em 30 dias
                    </span>
                  </span>
                  <span className="flex items-center gap-2">
                    <span className={`font-bold tabular-nums ${p.stockQty <= 0 ? 'text-danger' : 'text-warning'}`}>{p.stockQty <= 0 ? 'Esgotado' : p.stockQty}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setType('PURCHASE');
                        setProductId(p.id);
                        setMessage(null);
                        document.getElementById('st-qty')?.focus();
                      }}
                      className="btn-secondary px-2.5 py-1 text-xs"
                    >
                      Dar entrada
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="card overflow-hidden" aria-labelledby="historico">
        <h2 id="historico" className="border-b border-line p-4 font-bold text-ink">
          Histórico (últimos 200)
        </h2>
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Histórico do estoque (role para o lado)">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-subtle text-left text-xs text-ink-muted">
              <tr>
                <th className="px-4 py-2 font-semibold">Quando</th>
                <th className="px-4 py-2 font-semibold">Produto</th>
                <th className="px-4 py-2 font-semibold">Tipo</th>
                <th className="px-4 py-2 text-right font-semibold">Qtd.</th>
                <th className="px-4 py-2 text-right font-semibold">Saldo</th>
                <th className="px-4 py-2 font-semibold">Motivo</th>
                <th className="px-4 py-2 font-semibold">Quem</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {(stock?.movements ?? []).map((m) => {
                const when = formatDateTime(m.createdAt);
                return (
                  <tr key={m.id}>
                    <td className="whitespace-nowrap px-4 py-2 text-ink-muted">
                      {when.date} {when.time}
                    </td>
                    <td className="px-4 py-2 text-ink">{m.productName}</td>
                    <td className="px-4 py-2">
                      <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${TYPE[m.type].tone}`}>{TYPE[m.type].label}</span>
                    </td>
                    <td className={`px-4 py-2 text-right font-bold tabular-nums ${m.quantity > 0 ? 'text-success' : 'text-danger'}`}>{m.quantity > 0 ? `+${m.quantity}` : m.quantity}</td>
                    <td className="px-4 py-2 text-right tabular-nums text-ink">{m.balanceAfter}</td>
                    <td className="px-4 py-2 text-ink-muted">{m.orderCode ? `Pedido ${m.orderCode}` : m.reason ?? '—'}</td>
                    <td className="px-4 py-2 text-ink-muted">{m.by}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function Tile({ icon: Icon, label, value, hint, tone }: { icon: typeof Boxes; label: string; value: string; hint?: string; tone?: string }) {
  return (
    <div className="card p-4">
      <dt className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ink-muted">
        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
        {label}
      </dt>
      <dd className={`mt-1 text-2xl font-black tabular-nums ${tone ?? 'text-ink'}`}>{value}</dd>
      {hint && <dd className="text-xs text-ink-muted">{hint}</dd>}
    </div>
  );
}
