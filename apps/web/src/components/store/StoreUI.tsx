import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Minus, Plus, ShoppingBag, Snowflake, Trash2, ChevronRight } from 'lucide-react';
import { Modal } from '../Modal';
import { formatPrice } from '../../lib/format';
import { StoreInfo, StoreProduct, ageConfirmedHere, cartActions, categoryIcon, confirmAgeHere, hourLabel, minutesRange, useCart, cartCount } from '../../lib/store';

/** Foto do produto ou, sem foto, um cartão na cor do produto com o ícone da categoria */
export function ProductVisual({
  imageUrl,
  tint,
  icon,
  name,
  className = '',
  iconClassName = 'h-10 w-10',
}: {
  imageUrl: string | null;
  tint: string | null;
  icon: string;
  name: string;
  className?: string;
  iconClassName?: string;
}) {
  const Icon = categoryIcon(icon);
  if (imageUrl) {
    return <img src={imageUrl} alt="" loading="lazy" className={`h-full w-full bg-white object-contain ${className}`} />;
  }
  const color = tint || '#f59e0b';
  return (
    <div
      aria-hidden="true"
      className={`flex h-full w-full items-center justify-center ${className}`}
      style={{ background: `radial-gradient(120% 120% at 20% 10%, ${color}55 0%, ${color}cc 55%, ${color} 100%)` }}
      title={name}
    >
      <Icon className={`${iconClassName} text-white drop-shadow-md`} strokeWidth={1.6} />
    </div>
  );
}

export function QuantityStepper({
  value,
  max,
  onChange,
  label,
  size = 'md',
}: {
  value: number;
  max: number;
  onChange: (value: number) => void;
  label: string;
  size?: 'sm' | 'md';
}) {
  const box = size === 'sm' ? 'h-8 w-8' : 'h-9 w-9';
  return (
    <div className="inline-flex items-center gap-1 rounded-full bg-ink p-1 text-canvas shadow-lg" role="group" aria-label={`Quantidade de ${label}`}>
      <button
        type="button"
        onClick={() => onChange(value - 1)}
        className={`${box} inline-flex items-center justify-center rounded-full transition hover:bg-white/15`}
        aria-label={value === 1 ? `Tirar ${label} da sacola` : `Tirar um ${label}`}
      >
        {value === 1 ? <Trash2 className="h-4 w-4" aria-hidden="true" /> : <Minus className="h-4 w-4" aria-hidden="true" />}
      </button>
      <span className="min-w-[1.5rem] text-center text-sm font-extrabold tabular-nums" aria-live="polite">
        {value}
      </span>
      <button
        type="button"
        onClick={() => onChange(value + 1)}
        disabled={value >= max}
        className={`${box} inline-flex items-center justify-center rounded-full transition hover:bg-white/15 disabled:opacity-40`}
        aria-label={`Mais um ${label}`}
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * Cartão do produto: foto, selos (gelada, +18, desconto), preço "de/por" e o botão que vira +/−.
 * Produto +18 pede a confirmação de idade na primeira vez.
 */
export function ProductCard({
  product,
  quantity,
  onAdd,
  compact = false,
}: {
  product: StoreProduct;
  quantity: number;
  onAdd: (product: StoreProduct) => void;
  compact?: boolean;
}) {
  const discount = product.listPriceCents ? Math.round((1 - product.priceCents / product.listPriceCents) * 100) : 0;
  const title = `${product.name}${product.unitLabel ? ` ${product.unitLabel}` : ''}`;
  return (
    <article
      className={`group relative flex flex-col overflow-hidden rounded-2xl border bg-surface transition ${
        quantity > 0 ? 'border-accent shadow-md shadow-accent/10' : 'border-line hover:border-line-strong hover:shadow-sm'
      } ${compact ? 'w-40 flex-shrink-0 sm:w-44' : ''}`}
    >
      <div className={`relative aspect-square overflow-hidden ${product.soldOut ? 'grayscale' : ''}`}>
        <ProductVisual imageUrl={product.imageUrl} tint={product.tint} icon={product.icon} name={product.name} className="transition duration-300 group-hover:scale-105" />
        <div className="absolute left-2 top-2 flex flex-col items-start gap-1">
          {product.isCold && (
            <span className="inline-flex items-center gap-1 rounded-full bg-white/95 px-2 py-0.5 text-[11px] font-bold text-sky-800 shadow-sm">
              <Snowflake className="h-3 w-3" aria-hidden="true" />
              Gelada
            </span>
          )}
          {product.isAgeRestricted && <span className="rounded-full bg-zinc-950/90 px-2 py-0.5 text-[11px] font-bold text-white shadow-sm">+18</span>}
        </div>
        {discount > 0 && (
          <span className="absolute right-2 top-2 rounded-full bg-red-700 px-2 py-0.5 text-[11px] font-extrabold text-white shadow-sm">-{discount}%</span>
        )}
        {product.soldOut && (
          <div className="absolute inset-0 flex items-center justify-center bg-zinc-950/55">
            <span className="rounded-full bg-white px-3 py-1 text-xs font-extrabold uppercase tracking-wide text-zinc-900">Esgotado</span>
          </div>
        )}
        {!product.soldOut && (
          <div className="absolute bottom-2 right-2">
            {quantity > 0 ? (
              <QuantityStepper
                value={quantity}
                max={product.maxQuantity}
                label={title}
                size="sm"
                onChange={(v) => cartActions.set(product.id, Math.min(v, product.maxQuantity))}
              />
            ) : (
              <button
                type="button"
                onClick={() => onAdd(product)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-accent text-accent-ink shadow-lg ring-4 ring-surface/70 transition hover:bg-accent-hover active:scale-90"
                aria-label={`Adicionar ${title} à sacola`}
              >
                <Plus className="h-5 w-5" strokeWidth={2.5} aria-hidden="true" />
              </button>
            )}
          </div>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-0.5 p-3">
        <p className="flex flex-wrap items-baseline gap-x-1.5">
          <span className="text-base font-extrabold text-ink">{formatPrice(product.priceCents)}</span>
          {product.listPriceCents && (
            <span className="text-xs text-ink-muted line-through">
              <span className="sr-only">de </span>
              {formatPrice(product.listPriceCents)}
            </span>
          )}
        </p>
        <h3 className="line-clamp-2 text-sm font-semibold leading-snug text-ink">{product.name}</h3>
        {product.unitLabel && <p className="text-xs text-ink-muted">{product.unitLabel}</p>}
        {product.lowStock && !product.soldOut && <p className="mt-auto pt-1 text-[11px] font-bold text-warning">Últimas unidades</p>}
      </div>
    </article>
  );
}

/** Selo da loja: aberta (com tempo) ou fechada (com a próxima abertura) */
export function StoreStatusPill({ info, className = '' }: { info: StoreInfo | undefined; className?: string }) {
  if (!info) return null;
  const { state } = info;
  if (state.open) {
    return (
      <span className={`inline-flex items-center gap-2 rounded-full bg-success/10 px-3 py-1 text-xs font-bold text-success ${className}`}>
        <span className="live-dot h-2 w-2 rounded-full bg-current" aria-hidden="true" />
        {state.closesAt ? `Aberta até ${hourLabel(state.closesAt)}` : 'Aberta agora'}
        {info.delivery ? ` · entrega em ${minutesRange(info.delivery.etaMinMinutes, info.delivery.etaMaxMinutes)}` : ''}
      </span>
    );
  }
  return (
    <span className={`inline-flex items-center gap-2 rounded-full bg-danger/10 px-3 py-1 text-xs font-bold text-danger ${className}`}>
      <span className="h-2 w-2 rounded-full bg-current" aria-hidden="true" />
      {state.reason === 'PAUSED' ? 'Pausada' : 'Fechada'}
      {state.opensLabel ? ` · abre ${state.opensLabel}` : ''}
    </span>
  );
}

/**
 * Hook do botão "adicionar": produto +18 abre a confirmação de idade na primeira vez neste aparelho.
 * Quem diz que não tem 18 continua vendo tudo, mas não consegue colocar bebida alcoólica na sacola.
 */
export function useAddToCart() {
  const [pending, setPending] = useState<StoreProduct | null>(null);
  const [denied, setDenied] = useState(false);
  const add = (product: StoreProduct) => {
    if (product.isAgeRestricted && !ageConfirmedHere()) {
      setPending(product);
      return;
    }
    cartActions.add(product.id, 1, product.maxQuantity);
  };
  const gate = (
    <AgeGateModal
      product={pending}
      denied={denied}
      onConfirm={() => {
        confirmAgeHere();
        if (pending) cartActions.add(pending.id, 1, pending.maxQuantity);
        setPending(null);
      }}
      onDeny={() => setDenied(true)}
      onClose={() => {
        setPending(null);
        setDenied(false);
      }}
    />
  );
  return { add, gate };
}

function AgeGateModal({
  product,
  denied,
  onConfirm,
  onDeny,
  onClose,
}: {
  product: StoreProduct | null;
  denied: boolean;
  onConfirm: () => void;
  onDeny: () => void;
  onClose: () => void;
}) {
  if (!product) return null;
  return (
    <Modal open onClose={onClose} title={denied ? 'Bebida alcoólica só para maiores' : 'Você tem 18 anos ou mais?'} size="sm">
      {denied ? (
        <div className="space-y-4">
          <p className="text-sm text-ink">
            A venda de bebida alcoólica é proibida para menores de 18 anos. Você pode continuar comprando refrigerantes, águas, gelo e petiscos.
          </p>
          <button type="button" onClick={onClose} className="btn-primary w-full">
            Entendi
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-ink">
            <strong>{product.name}</strong> é bebida alcoólica. A venda é proibida para menores de 18 anos e, na entrega, o entregador confere um documento
            com foto.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={onDeny} className="btn-secondary">
              Não tenho
            </button>
            <button type="button" onClick={onConfirm} className="btn-primary">
              Tenho 18 ou mais
            </button>
          </div>
          <p className="text-center text-xs font-semibold text-ink-muted">Se beber, não dirija.</p>
        </div>
      )}
    </Modal>
  );
}

/** Barra fixa da sacola (acima da navegação de baixo no celular) */
export function CartBar({ totalCents, freeDeliveryAboveCents }: { totalCents: number; freeDeliveryAboveCents: number | null }) {
  const items = useCart();
  const count = cartCount(items);
  const [bump, setBump] = useState(false);
  const last = useRef(count);
  useEffect(() => {
    if (count > last.current) {
      setBump(true);
      const t = setTimeout(() => setBump(false), 400);
      last.current = count;
      return () => clearTimeout(t);
    }
    last.current = count;
  }, [count]);
  if (count === 0) return null;
  const missing = freeDeliveryAboveCents != null ? freeDeliveryAboveCents - totalCents : null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-30 px-3 xl:bottom-6">
      <div className="pointer-events-auto mx-auto max-w-xl">
        {missing != null && missing > 0 && (
          <p className="mx-auto mb-1.5 w-fit rounded-full bg-surface px-3 py-1 text-center text-xs font-semibold text-ink shadow-md ring-1 ring-line">
            Faltam <strong>{formatPrice(missing)}</strong> para a entrega grátis
          </p>
        )}
        <Link
          to="/loja/sacola"
          className={`flex items-center gap-3 rounded-2xl bg-ink px-4 py-3 text-canvas shadow-2xl shadow-black/30 transition hover:opacity-95 ${bump ? 'animate-pop' : ''}`}
        >
          <span className="relative inline-flex h-10 w-10 items-center justify-center rounded-xl bg-accent text-accent-ink">
            <ShoppingBag className="h-5 w-5" aria-hidden="true" />
            <span className="absolute -right-1.5 -top-1.5 inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-red-600 px-1 text-[11px] font-extrabold text-white">
              {count}
            </span>
          </span>
          <span className="flex-1 leading-tight">
            <span className="block text-sm font-extrabold">Ver sacola</span>
            <span className="block text-xs opacity-80">
              {count} {count === 1 ? 'item' : 'itens'}
            </span>
          </span>
          <span className="text-base font-extrabold tabular-nums">{formatPrice(totalCents)}</span>
          <ChevronRight className="h-5 w-5" aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}
