import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, Pencil, Snowflake, Camera, Trash2, FolderCog, ArrowUp, ArrowDown, ZoomIn } from 'lucide-react';
import { api, uploadFile } from '../../lib/api';
import { formatPrice, parsePriceInput as toCents } from '../../lib/format';
import { CATEGORY_ICON_KEYS, categoryIcon } from '../../lib/store';
import { Modal } from '../../components/Modal';
import { useAuth } from '../../context/AuthContext';
import { ProductVisual } from '../../components/store/StoreUI';

interface AdminProduct {
  id: string;
  categoryId: string;
  categoryName: string;
  icon: string;
  name: string;
  description: string | null;
  unitLabel: string | null;
  priceCents: number;
  promoPriceCents: number | null;
  effectivePriceCents: number;
  costCents: number | null;
  marginPercent: number | null;
  barcode: string | null;
  stockQty: number;
  minStock: number;
  trackStock: boolean;
  maxPerOrder: number | null;
  isCold: boolean;
  isAgeRestricted: boolean;
  isFeatured: boolean;
  isActive: boolean;
  tint: string | null;
  imageUrl: string | null;
  // Foto que veio de fora (ex.: Open Food Facts) e ainda não foi trocada pela do dono
  imageSource: string | null;
  lowStock: boolean;
  sold30d: number;
}

type Filter = 'all' | 'inactive' | 'noprice' | 'nophoto' | 'low' | 'promo';

interface AdminCategory {
  id: string;
  name: string;
  slug: string;
  icon: string;
  isActive: boolean;
  productCount: number;
}

const toMoney = (c: number | null | undefined) => (c == null ? '' : (c / 100).toFixed(2).replace('.', ','));

/** Produtos da conveniência: vitrine, preço "de/por", custo e margem, estoque, +18, gelada, foto */
export default function AdminStoreProductsPage() {
  const queryClient = useQueryClient();
  // Funcionário só tira e volta produto da vitrine: preço, custo e cadastro ficam com o dono
  const { isAdmin } = useAuth();
  const [term, setTerm] = useState('');
  const [category, setCategory] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [editing, setEditing] = useState<AdminProduct | 'new' | null>(null);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const { data: products = [], isLoading } = useQuery({ queryKey: ['admin', 'store', 'products'], queryFn: () => api<AdminProduct[]>('/admin/store/products') });
  const { data: categories = [] } = useQuery({ queryKey: ['admin', 'store', 'categories'], queryFn: () => api<AdminCategory[]>('/admin/store/categories') });

  const toggle = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => api(`/admin/store/products/${id}/active`, { method: 'PATCH', body: { isActive } }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'store'] });
      queryClient.invalidateQueries({ queryKey: ['store', 'catalog'] });
    },
  });

  const visible = useMemo(() => {
    const t = term.trim().toLowerCase();
    return products.filter(
      (p) =>
        (!t || `${p.name} ${p.unitLabel ?? ''} ${p.barcode ?? ''}`.toLowerCase().includes(t)) &&
        (!category || p.categoryId === category) &&
        (filter === 'all' ||
          (filter === 'low' && p.lowStock) ||
          (filter === 'inactive' && !p.isActive) ||
          (filter === 'noprice' && p.priceCents < 1) ||
          (filter === 'nophoto' && !p.imageUrl) ||
          (filter === 'promo' && p.promoPriceCents != null)),
    );
  }, [products, term, category, filter]);
  const unpriced = products.filter((p) => p.priceCents < 1).length;

  return (
    <div className="animate-fadeIn space-y-5">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow">Conveniência</p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">Produtos</h1>
          <p className="mt-1 text-sm text-ink-muted">
            {products.length} produtos · {products.filter((p) => p.isActive).length} na vitrine
            {unpriced > 0 ? ` · ${unpriced} sem preço` : ''} · {products.filter((p) => p.lowStock && p.isActive).length} com estoque baixo
          </p>
          {!isAdmin && <p className="mt-1 text-sm text-ink">Acabou um produto? Desmarque “Vitrine” e ele sai da loja na hora.</p>}
        </div>
        {isAdmin && (
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setCategoriesOpen(true)} className="btn-secondary">
            <FolderCog className="h-4 w-4" aria-hidden="true" />
            Categorias
          </button>
          <button type="button" onClick={() => setEditing('new')} className="btn-primary" disabled={categories.length === 0}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Novo produto
          </button>
        </div>
        )}
      </header>

      <div className="flex flex-col gap-2 lg:flex-row">
        <div className="relative flex-1">
          <label htmlFor="prod-search" className="sr-only">
            Buscar produto
          </label>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" aria-hidden="true" />
          <input id="prod-search" type="search" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Nome, embalagem ou código de barras" className="field pl-9" />
        </div>
        <label htmlFor="prod-cat" className="sr-only">
          Categoria
        </label>
        <select id="prod-cat" value={category} onChange={(e) => setCategory(e.target.value)} className="field lg:w-56">
          <option value="">Todas as categorias</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <div className="flex flex-wrap gap-1 rounded-xl bg-subtle p-1" role="group" aria-label="Filtro">
          {(
            [
              ['all', 'Todos'],
              ['inactive', 'Fora da vitrine'],
              ['noprice', 'Sem preço'],
              ['nophoto', 'Sem foto'],
              ['low', 'Estoque baixo'],
              ['promo', 'Em oferta'],
            ] as const
          ).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)} className={`whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold ${filter === k ? 'bg-surface text-ink shadow-sm' : 'text-ink-muted'}`}>
              {l}
            </button>
          ))}
        </div>
      </div>

      {isAdmin && unpriced > 0 && filter !== 'noprice' && (
        <div className="card flex flex-col gap-2 border-accent/40 bg-accent/10 p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-ink">
            <strong>{unpriced} produtos do catálogo esperando o seu preço.</strong> Eles não aparecem para o cliente. Escolha os que você vende, coloque o preço e ligue “Na vitrine”.
          </p>
          <button type="button" onClick={() => setFilter('noprice')} className="btn-secondary flex-shrink-0 px-3 py-2 text-xs">
            Ver os sem preço
          </button>
        </div>
      )}
      {isLoading && <p className="py-10 text-center text-sm text-ink-muted">Carregando produtos…</p>}
      {toggle.error && (
        <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger" role="alert">
          {toggle.error.message}
        </p>
      )}

      <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {visible.map((p) => (
          <li key={p.id} className={`card flex gap-3 p-3 ${p.isActive ? '' : 'bg-subtle'}`}>
            <div className="h-20 w-20 flex-shrink-0 overflow-hidden rounded-xl">
              <ProductVisual imageUrl={p.imageUrl} tint={p.tint} icon={p.icon} name={p.name} iconClassName="h-8 w-8" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold text-ink">{p.name}</p>
              <p className="truncate text-xs text-ink-muted">
                {p.unitLabel ? `${p.unitLabel} · ` : ''}
                {p.categoryName}
              </p>
              <p className="mt-0.5 text-sm">
                {p.priceCents < 1 ? <strong className="text-warning">Sem preço</strong> : <strong className="text-ink">{formatPrice(p.effectivePriceCents)}</strong>}
                {p.promoPriceCents != null && <span className="ml-1 text-xs text-ink-muted line-through">{formatPrice(p.priceCents)}</span>}
                {p.marginPercent != null && <span className={`ml-2 text-xs font-semibold ${p.marginPercent < 20 ? 'text-warning' : 'text-success'}`}>{p.marginPercent}% margem</span>}
              </p>
              <div className="mt-1 flex flex-wrap gap-1">
                {!p.isActive && <span className="rounded-full border border-line-strong px-2 py-0.5 text-[11px] font-bold text-ink-muted">Fora da vitrine</span>}
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${!p.trackStock ? 'bg-subtle text-ink-muted' : p.stockQty <= 0 ? 'bg-danger/10 text-danger' : p.lowStock ? 'bg-warning/15 text-warning' : 'bg-success/10 text-success'}`}>
                  {!p.trackStock ? 'Sem controle' : p.stockQty <= 0 ? 'Esgotado' : `${p.stockQty} em estoque`}
                </span>
                {p.isAgeRestricted && <span className="rounded-full bg-zinc-950 px-2 py-0.5 text-[11px] font-bold text-white">+18</span>}
                {p.isCold && (
                  <span className="inline-flex items-center gap-0.5 rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-bold text-sky-800">
                    <Snowflake className="h-3 w-3" aria-hidden="true" /> Gelada
                  </span>
                )}
                {p.sold30d > 0 && <span className="rounded-full bg-subtle px-2 py-0.5 text-[11px] font-semibold text-ink">{p.sold30d} vendidos/30d</span>}
              </div>
            </div>
            <div className="flex flex-col items-end justify-between gap-2">
              {isAdmin ? (
                <button type="button" onClick={() => setEditing(p)} className="btn-secondary px-2.5 py-1.5 text-xs" aria-label={`Editar ${p.name}`}>
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  Editar
                </button>
              ) : (
                <span />
              )}
              {p.priceCents < 1 ? (
                // Sem preço não vai para a vitrine: o dono abre, coloca o preço e liga
                isAdmin ? (
                  <button type="button" onClick={() => setEditing(p)} className="text-xs font-semibold text-accent-text underline underline-offset-2" aria-label={`Pôr preço em ${p.name}`}>
                    Pôr preço
                  </button>
                ) : (
                  <span className="text-xs text-ink-muted">Sem preço</span>
                )
              ) : (
                <label className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                  <input
                    type="checkbox"
                    checked={p.isActive}
                    onChange={(e) => toggle.mutate({ id: p.id, isActive: e.target.checked })}
                    className="h-4 w-4 accent-amber-500"
                  />
                  Vitrine
                </label>
              )}
            </div>
          </li>
        ))}
      </ul>
      {!isLoading && visible.length === 0 && <p className="card p-10 text-center text-sm text-ink-muted">Nenhum produto com esse filtro.</p>}

      {isAdmin && <ProductForm product={editing} categories={categories} onClose={() => setEditing(null)} />}
      {isAdmin && <CategoriesModal open={categoriesOpen} categories={categories} onClose={() => setCategoriesOpen(false)} />}
    </div>
  );
}

function ProductForm({ product, categories, onClose }: { product: AdminProduct | 'new' | null; categories: AdminCategory[]; onClose: () => void }) {
  const queryClient = useQueryClient();
  const editing = product && product !== 'new' ? product : null;
  const blank = {
    categoryId: categories[0]?.id ?? '',
    name: '',
    description: '',
    unitLabel: '',
    price: '',
    promo: '',
    cost: '',
    barcode: '',
    minStock: '0',
    maxPerOrder: '',
    initialStock: '',
    trackStock: true,
    isCold: false,
    isAgeRestricted: false,
    isFeatured: false,
    isActive: true,
    tint: '#f59e0b',
  };
  const [f, setF] = useState(blank);
  const [current, setCurrent] = useState<AdminProduct | null>(null);
  useEffect(() => {
    setCurrent(editing);
    setF(
      editing
        ? {
            categoryId: editing.categoryId,
            name: editing.name,
            description: editing.description ?? '',
            unitLabel: editing.unitLabel ?? '',
            // Produto do catálogo ainda sem preço: o campo vem vazio para o dono digitar o dele
            price: editing.priceCents > 0 ? toMoney(editing.priceCents) : '',
            promo: toMoney(editing.promoPriceCents),
            cost: toMoney(editing.costCents),
            barcode: editing.barcode ?? '',
            minStock: String(editing.minStock),
            maxPerOrder: editing.maxPerOrder ? String(editing.maxPerOrder) : '',
            initialStock: '',
            trackStock: editing.trackStock,
            isCold: editing.isCold,
            isAgeRestricted: editing.isAgeRestricted,
            isFeatured: editing.isFeatured,
            isActive: editing.isActive,
            tint: editing.tint ?? '#f59e0b',
          }
        : blank,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product]);

  const done = () => {
    queryClient.invalidateQueries({ queryKey: ['admin', 'store'] });
    queryClient.invalidateQueries({ queryKey: ['store', 'catalog'] });
  };
  const save = useMutation({
    mutationFn: async () => {
      // Valor que não dá para ler não pode virar "sem preço" calado
      const unreadable = ([['Preço', f.price], ['Preço da oferta', f.promo], ['Custo', f.cost]] as const).find(([, v]) => v.trim() && toCents(v) == null);
      if (unreadable) throw new Error(`${unreadable[0]} inválido: escreva como 7,90.`);
      const body = {
        categoryId: f.categoryId,
        name: f.name,
        description: f.description || null,
        unitLabel: f.unitLabel || null,
        priceCents: toCents(f.price) ?? 0,
        promoPriceCents: toCents(f.promo),
        costCents: toCents(f.cost),
        barcode: f.barcode || null,
        minStock: Number(f.minStock) || 0,
        maxPerOrder: f.maxPerOrder ? Number(f.maxPerOrder) : null,
        trackStock: f.trackStock,
        isCold: f.isCold,
        isAgeRestricted: f.isAgeRestricted,
        isFeatured: f.isFeatured,
        isActive: f.isActive,
        tint: f.tint,
        ...(editing ? {} : { initialStock: Number(f.initialStock) || 0 }),
      };
      return editing
        ? api<{ product: AdminProduct }>(`/admin/store/products/${editing.id}`, { method: 'PUT', body })
        : api<{ product: AdminProduct }>('/admin/store/products', { method: 'POST', body });
    },
    onSuccess: (res) => {
      done();
      if (editing) onClose();
      else setCurrent({ ...(res.product as AdminProduct) });
    },
  });
  const upload = useMutation({
    mutationFn: (file: File) => uploadFile<{ product: AdminProduct }>(`/admin/store/products/${current!.id}/image`, file),
    onSuccess: (res) => {
      setCurrent(res.product);
      done();
    },
  });
  const removeImage = useMutation({
    mutationFn: () => api<{ product: AdminProduct }>(`/admin/store/products/${current!.id}/image`, { method: 'DELETE' }),
    onSuccess: (res) => {
      setCurrent(res.product);
      done();
    },
  });
  const remove = useMutation({
    mutationFn: () => api<{ message: string }>(`/admin/store/products/${editing!.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      done();
      onClose();
    },
  });

  if (!product) return null;
  const set = (k: keyof typeof blank) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const check = (k: keyof typeof blank) => (e: React.ChangeEvent<HTMLInputElement>) => setF((x) => ({ ...x, [k]: e.target.checked }));
  const price = toCents(f.price);
  const promo = toCents(f.promo);
  const cost = toCents(f.cost);
  const charged = promo != null && price != null && promo < price ? promo : price;
  const margin = charged && cost != null ? Math.round(((charged - cost) / charged) * 1000) / 10 : null;
  const catIcon = categories.find((c) => c.id === f.categoryId)?.icon ?? 'package';

  // Depois de criar: oferece a foto antes de fechar
  if (!editing && current) {
    return (
      <Modal open onClose={onClose} title="Produto cadastrado" description="Quer colocar uma foto? (sem foto, o cartão fica na cor escolhida)">
        <PhotoBlock current={current} upload={upload} removeImage={removeImage} icon={catIcon} />
        <button type="button" onClick={onClose} className="btn-primary mt-4 w-full">
          Concluir
        </button>
      </Modal>
    );
  }

  return (
    <Modal open onClose={onClose} title={editing ? 'Editar produto' : 'Novo produto'} size="lg">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        className="space-y-4"
      >
        {editing && current && <PhotoBlock current={current} upload={upload} removeImage={removeImage} icon={catIcon} />}
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="pf-name" className="label">
              Nome
            </label>
            <input id="pf-name" required value={f.name} onChange={set('name')} className="field" placeholder="Ex.: Heineken Long Neck" />
          </div>
          <div>
            <label htmlFor="pf-unit" className="label">
              Embalagem / tamanho
            </label>
            <input id="pf-unit" value={f.unitLabel} onChange={set('unitLabel')} className="field" placeholder="Ex.: Garrafa 330 ml" />
          </div>
          <div>
            <label htmlFor="pf-cat" className="label">
              Categoria
            </label>
            <select id="pf-cat" value={f.categoryId} onChange={set('categoryId')} className="field">
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="pf-barcode" className="label">
              Código de barras <span className="font-normal text-ink-muted">(opcional)</span>
            </label>
            <input id="pf-barcode" inputMode="numeric" value={f.barcode} onChange={set('barcode')} className="field font-mono" />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <MoneyField id="pf-price" label="Preço" value={f.price} onChange={set('price')} required />
          <MoneyField id="pf-promo" label="Preço da oferta" value={f.promo} onChange={set('promo')} />
          <MoneyField id="pf-cost" label="Custo" value={f.cost} onChange={set('cost')} />
          <div>
            <p className="label">Margem</p>
            <p className={`rounded-xl bg-subtle px-3 py-2 text-sm font-bold ${margin == null ? 'text-ink-muted' : margin < 20 ? 'text-warning' : 'text-success'}`}>{margin == null ? 'informe o custo' : `${margin}%`}</p>
          </div>
        </div>
        {editing && editing.priceCents < 1 && !f.isActive && (
          <p className="text-xs text-ink-muted">Depois de pôr o preço, ligue “Na vitrine” aqui embaixo para o cliente ver o produto.</p>
        )}
        {promo != null && price != null && (
          <p className={`text-xs ${promo < price ? 'text-ink-muted' : 'text-danger'}`}>
            {promo < price ? `Na vitrine aparece "de ${formatPrice(price)} por ${formatPrice(promo)}". Só use se o preço normal foi praticado de verdade (Código de Defesa do Consumidor).` : 'O preço da oferta precisa ser menor que o preço normal.'}
          </p>
        )}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {!editing && (
            <div>
              <label htmlFor="pf-initial" className="label">
                Estoque agora
              </label>
              <input id="pf-initial" type="number" min={0} value={f.initialStock} onChange={set('initialStock')} className="field" disabled={!f.trackStock} />
            </div>
          )}
          <div>
            <label htmlFor="pf-min" className="label">
              Estoque mínimo
            </label>
            <input id="pf-min" type="number" min={0} value={f.minStock} onChange={set('minStock')} className="field" disabled={!f.trackStock} />
          </div>
          <div>
            <label htmlFor="pf-max" className="label">
              Máx. por pedido
            </label>
            <input id="pf-max" type="number" min={1} max={99} value={f.maxPerOrder} onChange={set('maxPerOrder')} className="field" placeholder="sem limite" />
          </div>
          <div>
            <label htmlFor="pf-tint" className="label">
              Cor do cartão
            </label>
            <input id="pf-tint" type="color" value={f.tint} onChange={set('tint')} className="h-10 w-full cursor-pointer rounded-xl border border-line-strong bg-surface p-1" />
          </div>
        </div>
        {editing && <p className="text-xs text-ink-muted">Para mudar a quantidade em estoque, lance uma entrada, perda ou contagem em Estoque (fica no histórico).</p>}
        <div>
          <label htmlFor="pf-desc" className="label">
            Descrição <span className="font-normal text-ink-muted">(opcional)</span>
          </label>
          <textarea id="pf-desc" rows={2} maxLength={500} value={f.description} onChange={set('description')} className="field" />
        </div>
        <fieldset className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <legend className="label">Marcações</legend>
          <Toggle checked={f.isActive} onChange={check('isActive')} label="Na vitrine" hint="Desligado, o cliente não vê" />
          <Toggle checked={f.isAgeRestricted} onChange={check('isAgeRestricted')} label="Bebida alcoólica (+18)" hint="Pede maioridade e documento na entrega" />
          <Toggle checked={f.isCold} onChange={check('isCold')} label="Selo “Gelada”" hint="Vai para a geladeira" />
          <Toggle checked={f.isFeatured} onChange={check('isFeatured')} label="Destaque" hint="Aparece nos mais pedidos da página inicial" />
          <Toggle checked={f.trackStock} onChange={check('trackStock')} label="Controlar estoque" hint="Esgota sozinho ao chegar a zero" />
        </fieldset>
        {(save.error || remove.error) && (
          <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger" role="alert">
            {(save.error || remove.error)!.message}
          </p>
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
          {editing ? (
            <button
              type="button"
              onClick={() => {
                if (window.confirm(`Excluir ${editing.name}? Se já foi vendido, ele só sai da vitrine.`)) remove.mutate();
              }}
              className="btn-danger"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Excluir
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="btn-secondary">
              Cancelar
            </button>
            <button type="submit" disabled={save.isPending} className="btn-primary">
              {save.isPending ? 'Salvando…' : editing ? 'Salvar' : 'Cadastrar'}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

function PhotoBlock({
  current,
  upload,
  removeImage,
  icon,
}: {
  current: AdminProduct;
  upload: { mutate: (f: File) => void; isPending: boolean; error: Error | null };
  removeImage: { mutate: () => void; isPending: boolean };
  icon: string;
}) {
  const [zoom, setZoom] = useState(false);
  const title = [current.name, current.unitLabel].filter(Boolean).join(' · ');
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
      {current.imageUrl ? (
        <button
          type="button"
          onClick={() => setZoom(true)}
          aria-label={`Ampliar a foto de ${title}`}
          className="relative h-48 w-48 flex-shrink-0 cursor-zoom-in overflow-hidden rounded-2xl border border-line transition hover:border-accent"
        >
          <ProductVisual imageUrl={current.imageUrl} tint={current.tint} icon={icon} name={current.name} />
          <span aria-hidden="true" className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full bg-zinc-950/85 px-2.5 py-1 text-xs font-bold text-white">
            <ZoomIn className="h-3.5 w-3.5" />
            Ampliar
          </span>
        </button>
      ) : (
        <div className="h-24 w-24 flex-shrink-0 overflow-hidden rounded-2xl border border-line">
          <ProductVisual imageUrl={null} tint={current.tint} icon={icon} name={current.name} />
        </div>
      )}
      {zoom && current.imageUrl && (
        <Modal open onClose={() => setZoom(false)} title={title} size="lg">
          <img src={current.imageUrl} alt={`Foto de ${title}`} className="mx-auto h-[min(70vh,40rem)] w-full rounded-xl bg-white object-contain" />
        </Modal>
      )}
      <div className="space-y-2">
        <label className="btn-secondary cursor-pointer px-3 py-2 text-xs">
          <Camera className="h-4 w-4" aria-hidden="true" />
          {upload.isPending ? 'Enviando…' : current.imageUrl ? 'Trocar foto' : 'Enviar foto'}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) upload.mutate(file);
              e.target.value = '';
            }}
          />
        </label>
        {current.imageUrl && (
          <button type="button" onClick={() => removeImage.mutate()} disabled={removeImage.isPending} className="block text-xs font-semibold text-danger hover:underline">
            Tirar foto
          </button>
        )}
        {current.imageUrl && current.imageSource && (
          <p className="max-w-xs text-xs text-ink">Foto do {current.imageSource}: confira se é o mesmo produto e tamanho. Se não for, troque pela sua.</p>
        )}
        <p className="text-xs text-ink-muted">JPG, PNG ou WebP até 4 MB. Fundo branco fica melhor.</p>
        {upload.error && <p className="text-xs text-danger">{upload.error.message}</p>}
      </div>
    </div>
  );
}

function MoneyField({ id, label, value, onChange, required = false }: { id: string; label: string; value: string; onChange: (e: React.ChangeEvent<HTMLInputElement>) => void; required?: boolean }) {
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <div className="relative">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-ink-muted">R$</span>
        <input id={id} inputMode="decimal" required={required} value={value} onChange={onChange} className="field pl-8 font-mono" placeholder="0,00" />
      </div>
    </div>
  );
}

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (e: React.ChangeEvent<HTMLInputElement>) => void; label: string; hint: string }) {
  return (
    <label className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition ${checked ? 'border-accent bg-accent/10' : 'border-line-strong'}`}>
      <input type="checkbox" checked={checked} onChange={onChange} className="mt-0.5 h-4 w-4 accent-amber-500" />
      <span className="text-sm">
        <span className="block font-semibold text-ink">{label}</span>
        <span className="block text-xs text-ink-muted">{hint}</span>
      </span>
    </label>
  );
}

function CategoriesModal({ open, categories, onClose }: { open: boolean; categories: AdminCategory[]; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('package');
  // Edição de uma categoria já criada (nome e ícone)
  const [editing, setEditing] = useState<{ id: string; name: string; icon: string } | null>(null);
  const done = () => {
    queryClient.invalidateQueries({ queryKey: ['admin', 'store'] });
    queryClient.invalidateQueries({ queryKey: ['store', 'catalog'] });
  };
  const create = useMutation({
    mutationFn: () => api('/admin/store/categories', { method: 'POST', body: { name, icon, isActive: true } }),
    onSuccess: () => {
      setName('');
      done();
    },
  });
  const update = useMutation({
    mutationFn: (c: AdminCategory) => api(`/admin/store/categories/${c.id}`, { method: 'PUT', body: { name: c.name, icon: c.icon, isActive: c.isActive } }),
    onSuccess: () => {
      setEditing(null);
      done();
    },
  });
  const remove = useMutation({ mutationFn: (id: string) => api(`/admin/store/categories/${id}`, { method: 'DELETE' }), onSuccess: done });
  const reorder = useMutation({ mutationFn: (ids: string[]) => api('/admin/store/categories/reorder', { method: 'POST', body: { ids } }), onSuccess: done });
  if (!open) return null;
  const move = (index: number, dir: -1 | 1) => {
    const ids = categories.map((c) => c.id);
    const target = index + dir;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    reorder.mutate(ids);
  };
  const error = create.error || update.error || remove.error || reorder.error;
  return (
    <Modal open onClose={onClose} title="Categorias" description="A ordem aqui é a ordem da vitrine." size="lg">
      <div className="space-y-4">
        <ul className="divide-y divide-line rounded-xl border border-line">
          {categories.map((c, i) => {
            const Icon = categoryIcon(c.icon);
            if (editing?.id === c.id) {
              return (
                <li key={c.id} className="p-3">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      update.mutate({ ...c, name: editing.name.trim(), icon: editing.icon });
                    }}
                    className="space-y-2"
                  >
                    <label htmlFor={`cat-edit-${c.id}`} className="label">
                      Nome da categoria
                    </label>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <input
                        id={`cat-edit-${c.id}`}
                        required
                        minLength={2}
                        maxLength={60}
                        value={editing.name}
                        onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                        className="field flex-1"
                        autoFocus
                      />
                      <div className="flex gap-2">
                        <button type="button" onClick={() => setEditing(null)} className="btn-secondary">
                          Cancelar
                        </button>
                        <button type="submit" disabled={update.isPending} className="btn-primary">
                          {update.isPending ? 'Salvando…' : 'Salvar'}
                        </button>
                      </div>
                    </div>
                    <IconPicker value={editing.icon} onChange={(k) => setEditing({ ...editing, icon: k })} />
                  </form>
                </li>
              );
            }
            return (
              <li key={c.id} className="flex flex-wrap items-center gap-2 p-2.5">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-accent/15 text-accent-text">
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1 text-sm">
                  <span className="font-semibold text-ink">{c.name}</span> <span className="text-ink-muted">· {c.productCount} produtos</span>
                </span>
                <label className="flex items-center gap-1 text-xs text-ink">
                  <input type="checkbox" checked={c.isActive} onChange={(e) => update.mutate({ ...c, isActive: e.target.checked })} className="h-4 w-4 accent-amber-500" />
                  Ativa
                </label>
                <button type="button" onClick={() => setEditing({ id: c.id, name: c.name, icon: c.icon })} className="rounded-lg p-1.5 text-ink-muted hover:bg-subtle hover:text-ink" aria-label={`Editar ${c.name}`}>
                  <Pencil className="h-4 w-4" aria-hidden="true" />
                </button>
                <button type="button" onClick={() => move(i, -1)} disabled={i === 0} className="rounded-lg p-1.5 text-ink-muted hover:bg-subtle disabled:opacity-30" aria-label={`Subir ${c.name}`}>
                  <ArrowUp className="h-4 w-4" aria-hidden="true" />
                </button>
                <button type="button" onClick={() => move(i, 1)} disabled={i === categories.length - 1} className="rounded-lg p-1.5 text-ink-muted hover:bg-subtle disabled:opacity-30" aria-label={`Descer ${c.name}`}>
                  <ArrowDown className="h-4 w-4" aria-hidden="true" />
                </button>
                {c.productCount === 0 && (
                  <button type="button" onClick={() => remove.mutate(c.id)} className="rounded-lg p-1.5 text-danger hover:bg-danger/10" aria-label={`Apagar ${c.name}`}>
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
          className="space-y-2 rounded-xl bg-subtle p-3"
        >
          <p className="text-sm font-bold text-ink">Nova categoria</p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <label htmlFor="cat-name" className="sr-only">
              Nome
            </label>
            <input id="cat-name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Vinhos" className="field flex-1" />
            <button type="submit" disabled={create.isPending} className="btn-primary">
              Criar
            </button>
          </div>
          <IconPicker value={icon} onChange={setIcon} />
        </form>
        {error && (
          <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger" role="alert">
            {error.message}
          </p>
        )}
      </div>
    </Modal>
  );
}

const ICON_NAMES: Record<string, string> = {
  beer: 'Cerveja',
  wine: 'Destilados e drinks',
  'cup-soda': 'Refrigerante',
  zap: 'Energético',
  snowflake: 'Gelo',
  popcorn: 'Petiscos',
  'ice-cream': 'Sorvete',
  gift: 'Kits e combos',
  car: 'Carro',
  'shopping-basket': 'Mercearia',
  flame: 'Churrasco',
  cookie: 'Doces',
  coffee: 'Café',
  sparkles: 'Destaque',
  package: 'Outros',
};

/** Ícone mostrado na faixa de categorias e nos produtos sem foto */
function IconPicker({ value, onChange }: { value: string; onChange: (key: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Ícone da categoria">
      {CATEGORY_ICON_KEYS.map((k) => {
        const Icon = categoryIcon(k);
        return (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={value === k}
            aria-label={ICON_NAMES[k] ?? k}
            title={ICON_NAMES[k] ?? k}
            onClick={() => onChange(k)}
            className={`inline-flex h-9 w-9 items-center justify-center rounded-lg border ${value === k ? 'border-accent bg-accent/15 text-accent-text' : 'border-line-strong text-ink-muted hover:text-ink'}`}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}
