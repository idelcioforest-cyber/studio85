import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Banknote, CheckCircle2, CreditCard, Minus, Plus, QrCode, ScanBarcode, ShoppingBasket, Trash2, type LucideIcon } from 'lucide-react';
import { STORE_COUNTER_PAYMENTS, StoreCounterPayment, barcodeKey, storePaymentLabels } from '@autowash/shared';
import { api } from '../../lib/api';
import { centsToInput, formatPrice, parsePriceInput } from '../../lib/format';
import { foldText } from '../../lib/store';
import { Modal } from '../Modal';
import { BarcodeCamera, BarcodeCameraButton } from './BarcodeCamera';
import { ProductVisual } from './StoreUI';
import { FormError, MoneyInput, PrintButton, RegisterSession, printSale } from './RegisterParts';

interface PosProduct {
  id: string;
  categoryId: string;
  categoryName: string;
  icon: string;
  name: string;
  unitLabel: string | null;
  priceCents: number;
  effectivePriceCents: number;
  barcode: string | null;
  stockQty: number;
  trackStock: boolean;
  isAgeRestricted: boolean;
  tint: string | null;
  imageUrl: string | null;
  sold30d: number;
}

interface Line {
  product: PosProduct;
  quantity: number;
  totalCents: number;
}

type SetQuantity = (productId: string, quantity: number) => void;

const DRAFT_KEY = 'studio85_pos_sale';
const PAYMENT: Record<StoreCounterPayment, { label: string; icon: LucideIcon }> = {
  CASH: { label: 'Dinheiro', icon: Banknote },
  PIX_COUNTER: { label: 'Pix', icon: QrCode },
  DEBIT_COUNTER: { label: 'Débito', icon: CreditCard },
  CREDIT_COUNTER: { label: 'Crédito', icon: CreditCard },
};

// Código no fim do texto: se sobrou um nome na busca, o leitor escreve logo depois dele
const scannedCode = (s: string) => s.trim().match(/\d{8,14}$/)?.[0] ?? null;
const fullName = (p: PosProduct) => `${p.name}${p.unitLabel ? ` · ${p.unitLabel}` : ''}`;
const itemCount = (n: number) => `${n} ${n === 1 ? 'item' : 'itens'}`;

/**
 * Venda em andamento: fica guardada na aba, para não se perder ao abrir Pedidos no meio da venda.
 * O número da venda só muda quando ela termina; repetir o envio não registra duas vezes.
 */
function useDraft() {
  const [draft, setDraft] = useState<{ saleId: string; items: { productId: string; quantity: number }[] }>(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? 'null');
      if (saved?.saleId && Array.isArray(saved.items)) return saved;
    } catch {
      // ignora
    }
    return { saleId: crypto.randomUUID(), items: [] };
  });
  useEffect(() => {
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    } catch {
      // ignora
    }
  }, [draft]);
  const setQuantity: SetQuantity = (productId, quantity) =>
    setDraft((d) => {
      const capped = Math.min(99, quantity);
      if (capped < 1) return { ...d, items: d.items.filter((i) => i.productId !== productId) };
      return d.items.some((i) => i.productId === productId)
        ? { ...d, items: d.items.map((i) => (i.productId === productId ? { ...i, quantity: capped } : i)) }
        : { ...d, items: [...d.items, { productId, quantity: capped }] };
    });
  return { draft, setQuantity, reset: () => setDraft({ saleId: crypto.randomUUID(), items: [] }) };
}

/** Venda no balcão: produtos (toque, busca ou leitor de código de barras), lista da venda e recebimento */
export function RegisterSale({ session, isAdmin }: { session: RegisterSession; isAdmin: boolean }) {
  const { draft, setQuantity, reset } = useDraft();
  const [term, setTerm] = useState('');
  const [category, setCategory] = useState('');
  const [feedback, setFeedback] = useState<{ text: string; problem: boolean; code?: string } | null>(null);
  const [paying, setPaying] = useState(false);
  const [camera, setCamera] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const { data: products = [], isLoading, error } = useQuery({ queryKey: ['admin', 'store', 'products'], queryFn: () => api<PosProduct[]>('/admin/store/products') });

  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const lines: Line[] = draft.items.flatMap((i) => {
    const product = byId.get(i.productId);
    return product ? [{ product, quantity: i.quantity, totalCents: product.effectivePriceCents * i.quantity }] : [];
  });
  const count = lines.reduce((sum, l) => sum + l.quantity, 0);
  const subtotal = lines.reduce((sum, l) => sum + l.totalCents, 0);
  const quantityOf = (id: string) => lines.find((l) => l.product.id === id)?.quantity ?? 0;

  const sellable = useMemo(() => products.filter((p) => p.priceCents > 0), [products]);
  const categories = useMemo(() => [...new Map(sellable.map((p) => [p.categoryId, p.categoryName])).entries()], [sellable]);
  const results = useMemo(() => {
    const words = foldText(term).split(/\s+/).filter(Boolean);
    // Sem busca só aparece o que dá para vender; buscando, o produto sem preço aparece com o aviso
    return (words.length ? products : sellable)
      .filter((p) => (words.length > 0 || !category || p.categoryId === category) && words.every((w) => foldText(`${p.name} ${p.unitLabel ?? ''} ${p.barcode ?? ''}`).includes(w)))
      .sort((a, b) => Number(b.priceCents > 0) - Number(a.priceCents > 0) || b.sold30d - a.sold30d || a.name.localeCompare(b.name, 'pt-BR'));
  }, [products, sellable, term, category]);

  const add = (p: PosProduct, code?: string) => {
    if (p.priceCents < 1) {
      setFeedback({ text: `${fullName(p)} está sem preço${isAdmin ? ': coloque em Produtos para vender.' : '. Peça para o dono cadastrar.'}`, problem: true, code });
      return;
    }
    const quantity = quantityOf(p.id) + 1;
    setQuantity(p.id, quantity);
    setFeedback({ text: `${fullName(p)}: ${quantity} na venda`, problem: false });
  };

  const addByCode = (code: string) => {
    const target = products.find((p) => p.barcode && barcodeKey(p.barcode) === barcodeKey(code));
    if (target) add(target, code);
    else setFeedback({ text: `O código ${code} não está em nenhum produto.${isAdmin ? '' : ' Busque pelo nome ou peça para o dono cadastrar.'}`, problem: true, code });
  };

  // Leitor de código de barras: ele digita o código e aperta Enter, como um teclado
  const submitSearch = () => {
    if (!term.trim()) return;
    const code = scannedCode(term);
    if (code) addByCode(code);
    else if (results.length === 1) add(results[0]);
    else return;
    setTerm('');
  };

  // Com o foco em outro lugar da tela, o número que o leitor manda vai para a busca
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!/^\d$/.test(e.key) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.querySelector('[role="dialog"]') || (e.target as HTMLElement).closest('input, textarea, select')) return;
      searchRef.current?.focus();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const feedbackLine = (
    <p className={`min-h-[1.25rem] text-sm font-semibold ${feedback?.problem ? 'text-danger' : 'text-success'}`} role="status">
      {feedback?.text}
      {feedback?.code && isAdmin && (
        <>
          {' '}
          <Link to={`/admin/loja/produtos?codigo=${feedback.code}`} className="whitespace-nowrap text-accent-text underline">
            Abrir no cadastro
          </Link>
        </>
      )}
    </p>
  );

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_21rem] lg:items-start">
      {camera && (
        <BarcodeCamera onCode={addByCode} onClose={() => setCamera(false)} hint="Aponte para o código. Para somar outro igual, afaste e aponte de novo.">
          <div className="mt-3 space-y-1">
            {feedbackLine}
            {count > 0 && (
              <p className="flex items-baseline justify-between text-ink">
                <span className="text-sm">Na venda: {itemCount(count)}</span>
                <span className="text-lg font-black tabular-nums">{formatPrice(subtotal)}</span>
              </p>
            )}
          </div>
        </BarcodeCamera>
      )}
      <section className="min-w-0 space-y-3" aria-label="Produtos">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitSearch();
          }}
          className="flex gap-2"
        >
          <div className="relative min-w-0 flex-1">
            <label htmlFor="pos-busca" className="sr-only">
              Buscar produto ou ler o código de barras
            </label>
            <ScanBarcode className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-muted" aria-hidden="true" />
            <input
              id="pos-busca"
              ref={searchRef}
              type="search"
              autoComplete="off"
              enterKeyHint="done"
              value={term}
              onChange={(e) => {
                setTerm(e.target.value);
                if (feedback?.problem) setFeedback(null);
              }}
              placeholder="Nome ou código de barras"
              className="field py-3 pl-11 text-base"
            />
          </div>
          <BarcodeCameraButton onClick={() => setCamera(true)} />
        </form>
        {!camera && feedbackLine}
        {!term.trim() && categories.length > 1 && (
          <div className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0" role="group" aria-label="Categoria">
            {[['', 'Todos'] as [string, string], ...categories].map(([id, name]) => (
              <button
                key={id}
                type="button"
                aria-pressed={category === id}
                onClick={() => setCategory(id)}
                className={`whitespace-nowrap rounded-full border px-3 py-1.5 text-sm font-semibold ${category === id ? 'border-ink bg-ink text-canvas' : 'border-line-strong text-ink hover:bg-subtle'}`}
              >
                {name}
              </button>
            ))}
          </div>
        )}
        <FormError error={error} />
        {isLoading && <p className="py-10 text-center text-sm text-ink-muted">Carregando produtos…</p>}
        {!isLoading && !error && results.length === 0 && (
          <p className="card p-6 text-center text-sm text-ink-muted">
            {term.trim() ? 'Nenhum produto com essa busca.' : 'Nenhum produto com preço ainda.'}{' '}
            {isAdmin && (
              <Link to="/admin/loja/produtos" className="font-semibold text-accent-text underline">
                Abrir Produtos
              </Link>
            )}
          </p>
        )}
        <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
          {results.map((p) => (
            <li key={p.id}>
              <ProductTile
                product={p}
                inCart={quantityOf(p.id)}
                onAdd={() => {
                  add(p);
                  setTerm('');
                }}
              />
            </li>
          ))}
        </ul>
        {/* Espaço para a barra de receber não cobrir o último produto */}
        {count > 0 && <div className="h-20 lg:hidden" aria-hidden="true" />}
      </section>

      <section className="card hidden flex-col p-4 lg:sticky lg:top-36 lg:flex lg:max-h-[max(20rem,calc(100vh-24rem))] xl:max-h-[max(20rem,calc(100vh-20.5rem))]" aria-label="Venda atual">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-bold text-ink">Venda atual</h2>
          {count > 0 && (
            <button type="button" onClick={reset} className="rounded-lg px-2 py-1 text-xs font-semibold text-danger hover:bg-danger/10">
              Limpar
            </button>
          )}
        </div>
        {count === 0 ? (
          <div className="py-10 text-center text-sm text-ink-muted">
            <ShoppingBasket className="mx-auto mb-2 h-8 w-8" aria-hidden="true" />
            Toque nos produtos ou passe o leitor.
          </div>
        ) : (
          <>
            <div className="-mx-1 mt-2 min-h-0 flex-1 overflow-y-auto px-1">
              <CartLines lines={lines} setQuantity={setQuantity} />
            </div>
            <div className="mt-3 border-t border-line pt-3">
              <p className="flex items-baseline justify-between">
                <span className="text-sm text-ink-muted">Total · {itemCount(count)}</span>
                <span className="text-2xl font-black tabular-nums text-ink">{formatPrice(subtotal)}</span>
              </p>
              <button type="button" onClick={() => setPaying(true)} className="btn-primary mt-3 w-full py-3 text-base">
                Receber
              </button>
            </div>
          </>
        )}
      </section>

      {/* Celular: a venda fica numa barra logo acima do menu de baixo */}
      {count > 0 && (
        <div className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-30 border-t border-line bg-surface/95 p-3 backdrop-blur lg:hidden">
          <button type="button" onClick={() => setPaying(true)} className="btn-primary w-full justify-between py-3 text-base">
            <span>Receber · {itemCount(count)}</span>
            <span className="tabular-nums">{formatPrice(subtotal)}</span>
          </button>
        </div>
      )}

      {paying && (
        <Checkout
          session={session}
          saleId={draft.saleId}
          lines={lines}
          subtotal={subtotal}
          isAdmin={isAdmin}
          setQuantity={setQuantity}
          onClear={reset}
          onSold={() => {
            reset();
            setFeedback(null);
          }}
          onClose={() => {
            setPaying(false);
            // Pronto para o próximo cliente (no celular não abre o teclado sem pedir)
            if (window.matchMedia('(pointer: fine)').matches) setTimeout(() => searchRef.current?.focus(), 0);
          }}
        />
      )}
    </div>
  );
}

function ProductTile({ product: p, inCart, onAdd }: { product: PosProduct; inCart: number; onAdd: () => void }) {
  const priced = p.priceCents > 0;
  return (
    <button
      type="button"
      onClick={onAdd}
      className={`card relative flex h-full w-full flex-col overflow-hidden text-left transition hover:border-accent active:scale-[0.98] ${inCart ? 'border-accent ring-1 ring-accent' : ''}`}
    >
      <span className={`block h-24 w-full overflow-hidden bg-white ${priced ? '' : 'grayscale'}`}>
        <ProductVisual imageUrl={p.imageUrl} tint={p.tint} icon={p.icon} name={p.name} iconClassName="h-8 w-8" />
      </span>
      {inCart > 0 && (
        <span className="absolute right-2 top-2 min-w-[1.75rem] rounded-full bg-accent px-2 py-0.5 text-center text-sm font-black text-accent-ink">
          {inCart}
          <span className="sr-only"> na venda</span>
        </span>
      )}
      <span className="flex flex-1 flex-col p-2.5">
        <span className="text-sm font-semibold leading-snug text-ink">{p.name}</span>
        {p.unitLabel && <span className="text-xs text-ink-muted">{p.unitLabel}</span>}
        <span className="mt-auto flex items-baseline justify-between gap-2 pt-1">
          <span className={`font-extrabold tabular-nums ${priced ? 'text-ink' : 'text-sm text-ink-muted'}`}>{priced ? formatPrice(p.effectivePriceCents) : 'Sem preço'}</span>
          {priced && p.trackStock && <span className={`text-xs tabular-nums ${p.stockQty <= 0 ? 'text-danger' : 'text-ink-muted'}`}>{p.stockQty} un.</span>}
        </span>
      </span>
    </button>
  );
}

function CartLines({ lines, setQuantity }: { lines: Line[]; setQuantity: SetQuantity }) {
  return (
    <ul className="divide-y divide-line">
      {lines.map(({ product: p, quantity, totalCents }) => (
        <li key={p.id} className="py-2.5">
          <div className="flex items-start justify-between gap-3">
            <p className="min-w-0 text-sm font-semibold leading-snug text-ink">
              {p.name}
              <span className="block text-xs font-normal text-ink-muted">
                {p.unitLabel ? `${p.unitLabel} · ` : ''}
                {formatPrice(p.effectivePriceCents)}
              </span>
            </p>
            <span className="text-sm font-bold tabular-nums text-ink">{formatPrice(totalCents)}</span>
          </div>
          <div className="mt-1.5 flex items-center gap-1">
            <button type="button" onClick={() => setQuantity(p.id, quantity - 1)} aria-label={quantity === 1 ? `Tirar ${fullName(p)} da venda` : `Tirar um ${fullName(p)}`} className="btn-secondary h-9 w-9 p-0">
              {quantity === 1 ? <Trash2 className="h-4 w-4" aria-hidden="true" /> : <Minus className="h-4 w-4" aria-hidden="true" />}
            </button>
            <input
              inputMode="numeric"
              value={quantity}
              onFocus={(e) => e.target.select()}
              onChange={(e) => {
                const n = Number(e.target.value.replace(/\D/g, ''));
                if (n >= 1) setQuantity(p.id, n);
              }}
              aria-label={`Quantidade de ${fullName(p)}`}
              className="field h-9 w-14 px-1 py-0 text-center font-bold tabular-nums"
            />
            <button type="button" onClick={() => setQuantity(p.id, quantity + 1)} disabled={quantity >= 99} aria-label={`Mais um ${fullName(p)}`} className="btn-secondary h-9 w-9 p-0">
              <Plus className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          {p.trackStock && quantity > p.stockQty && (
            <p className="mt-1 text-xs text-warning">O sistema tem {Math.max(0, p.stockQty)} em estoque. Pode vender; depois confira a contagem.</p>
          )}
        </li>
      ))}
    </ul>
  );
}

interface Sold {
  id: string;
  code: string;
  totalCents: number;
  paymentMethod: StoreCounterPayment;
  changeCents: number;
}

function Checkout({
  session,
  saleId,
  lines,
  subtotal,
  isAdmin,
  setQuantity,
  onClear,
  onSold,
  onClose,
}: {
  session: RegisterSession;
  saleId: string;
  lines: Line[];
  subtotal: number;
  isAdmin: boolean;
  setQuantity: SetQuantity;
  onClear: () => void;
  onSold: () => void;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [method, setMethod] = useState<StoreCounterPayment | null>(null);
  const [received, setReceived] = useState('');
  const [discount, setDiscount] = useState('');
  const [adult, setAdult] = useState(false);
  const [done, setDone] = useState<Sold | null>(null);
  const nextRef = useRef<HTMLButtonElement>(null);

  const discountCents = discount.trim() === '' ? 0 : parsePriceInput(discount);
  const total = subtotal - (discountCents ?? 0);
  const typedReceived = method === 'CASH' && received.trim() !== '';
  const receivedCents = typedReceived ? parsePriceInput(received) : null;
  const short = receivedCents != null && receivedCents < total;
  const restricted = lines.some((l) => l.product.isAgeRestricted);
  const ready = method != null && discountCents != null && total > 0 && !short && (!typedReceived || receivedCents != null) && (!restricted || adult);
  // Notas que cobrem o valor, da menor para a maior
  const notes = [500, 1000, 2000, 5000, 10000, 20000].filter((n) => n > total).slice(0, 3);

  const sell = useMutation({
    mutationFn: () =>
      api<{ sale: Sold }>('/admin/store/register/sales', {
        method: 'POST',
        body: {
          saleId,
          items: lines.map((l) => ({ productId: l.product.id, quantity: l.quantity })),
          paymentMethod: method,
          expectedTotalCents: total,
          discountCents: discountCents ?? 0,
          receivedCents,
          ageConfirmed: restricted ? adult : undefined,
        },
      }),
    onSuccess: (res) => {
      setDone(res.sale);
      onSold();
      queryClient.invalidateQueries({ queryKey: ['admin', 'store'] });
    },
    // Preço que mudou ou venda que já tinha entrado: a tela se atualiza antes de tentar de novo
    onError: () => queryClient.invalidateQueries({ queryKey: ['admin', 'store'] }),
  });
  useEffect(() => {
    if (done) nextRef.current?.focus();
  }, [done]);
  // Tirou o último item pelo celular: não há o que receber
  useEffect(() => {
    if (!done && lines.length === 0) onClose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines.length, done]);

  if (done) {
    const entry = session.entries.find((e) => e.type === 'SALE' && e.order?.id === done.id);
    return (
      <Modal open onClose={onClose} title="Venda registrada" description={`${done.code} · ${storePaymentLabels[done.paymentMethod]}`}>
        <div className="space-y-4 text-center">
          <CheckCircle2 className="mx-auto h-12 w-12 text-success" aria-hidden="true" />
          <div role="status">
            <p className="text-sm text-ink-muted">{done.changeCents > 0 ? 'Troco' : 'Recebido'}</p>
            <p className="text-4xl font-black tabular-nums text-ink">{formatPrice(done.changeCents > 0 ? done.changeCents : done.totalCents)}</p>
            {done.changeCents > 0 && <p className="mt-1 text-sm text-ink-muted">Total {formatPrice(done.totalCents)}</p>}
          </div>
          <div className="flex flex-col gap-2">
            <button ref={nextRef} type="button" onClick={onClose} className="btn-primary w-full py-3 text-base">
              Próxima venda
            </button>
            {entry && <PrintButton onPrint={() => printSale(entry)} label="Imprimir comprovante" className="btn-secondary w-full" />}
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal open onClose={onClose} title="Receber">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (ready && !sell.isPending) sell.mutate();
        }}
        className="space-y-4"
      >
        <p className="text-center">
          <span className="block text-sm text-ink-muted">Total</span>
          <span className="text-4xl font-black tabular-nums text-ink">{formatPrice(Math.max(0, total))}</span>
          {Boolean(discountCents) && <span className="block text-sm text-ink-muted">de {formatPrice(subtotal)}</span>}
        </p>
        <div className="rounded-xl bg-subtle px-3 lg:hidden">
          <CartLines lines={lines} setQuantity={setQuantity} />
          <button type="button" onClick={onClear} className="mb-2 rounded-lg px-2 py-2 text-xs font-semibold text-danger hover:bg-danger/10">
            Limpar a venda
          </button>
        </div>
        <fieldset>
          <legend className="label">Como o cliente paga?</legend>
          <div className="grid grid-cols-2 gap-2">
            {STORE_COUNTER_PAYMENTS.map((m) => {
              const { label, icon: Icon } = PAYMENT[m];
              return (
                <label
                  key={m}
                  className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-3 text-sm font-bold text-ink focus-within:ring-2 focus-within:ring-accent ${method === m ? 'border-accent bg-accent/15' : 'border-line-strong hover:bg-subtle'}`}
                >
                  <input type="radio" name="pos-pagamento" className="sr-only" checked={method === m} onChange={() => setMethod(m)} />
                  <Icon className="h-5 w-5" aria-hidden="true" />
                  {label}
                </label>
              );
            })}
          </div>
          {method && method !== 'CASH' && (
            <p className="mt-2 text-xs text-ink-muted">Cobre {method === 'PIX_COUNTER' ? 'no Pix da loja' : 'na maquininha'} e confirme aqui depois de aprovado.</p>
          )}
        </fieldset>
        {method === 'CASH' && (
          <div className="space-y-2">
            <MoneyInput id="pos-recebido" label="Quanto o cliente entregou?" value={received} onChange={setReceived} big hint="Em branco: valor certo, sem troco." />
            {notes.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {notes.map((n) => (
                  <button key={n} type="button" onClick={() => setReceived(centsToInput(n))} className="rounded-full border border-line-strong px-3 py-1.5 text-sm font-semibold text-ink hover:bg-subtle">
                    {formatPrice(n)}
                  </button>
                ))}
              </div>
            )}
            {receivedCents != null && (
              <p className={`flex items-baseline justify-between rounded-xl p-3 ${short ? 'bg-danger/10 text-danger' : 'bg-success/10 text-success'}`} role="status">
                <span className="text-sm font-semibold">{short ? 'Falta' : 'Troco'}</span>
                <span className="text-2xl font-black tabular-nums">{formatPrice(Math.abs(receivedCents - total))}</span>
              </p>
            )}
          </div>
        )}
        {isAdmin && <MoneyInput id="pos-desconto" label="Desconto (opcional)" value={discount} onChange={setDiscount} />}
        {total <= 0 && <p className="text-sm text-danger">O desconto precisa ser menor que o valor da venda.</p>}
        {restricted && (
          <label className="flex items-start gap-3 rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm text-ink">
            <input type="checkbox" checked={adult} onChange={(e) => setAdult(e.target.checked)} className="mt-0.5 h-5 w-5 flex-shrink-0 accent-amber-500" />
            <span>
              <strong>O cliente tem 18 anos ou mais.</strong> Na dúvida, peça o documento.
            </span>
          </label>
        )}
        <FormError error={sell.error} />
        <button type="submit" disabled={!ready || sell.isPending} className="btn-primary w-full py-3 text-base">
          {sell.isPending ? 'Registrando…' : 'Confirmar venda'}
        </button>
      </form>
    </Modal>
  );
}
