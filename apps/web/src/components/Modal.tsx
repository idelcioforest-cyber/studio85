import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  size?: 'sm' | 'md' | 'lg';
  children: React.ReactNode;
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Janelas abertas, da mais antiga para a mais nova: só a de cima responde ao teclado (ex.: foto ampliada sobre a edição)
const openModals: string[] = [];

/**
 * Diálogo acessível: fecha com Esc, mantém o foco dentro e o devolve ao fechar.
 * Fica direto no body, por cima de tudo: dentro da página ele herdava margens e não cobria o topo.
 */
export function Modal({ open, onClose, title, description, size = 'md', children }: ModalProps) {
  const titleId = useId();
  const descId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    // Foca o primeiro campo do conteúdo (não o botão de fechar)
    (panel?.querySelector<HTMLElement>(`[data-modal-body] :is(${FOCUSABLE})`) ?? panel?.querySelector<HTMLElement>(FOCUSABLE))?.focus();
    document.body.style.overflow = 'hidden';
    openModals.push(titleId);

    const onKeyDown = (e: KeyboardEvent) => {
      if (openModals[openModals.length - 1] !== titleId) return;
      if (e.key === 'Escape') {
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab' || !panel) return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      openModals.splice(openModals.lastIndexOf(titleId), 1);
      if (openModals.length === 0) document.body.style.overflow = '';
      previouslyFocused?.focus();
    };
  }, [open, titleId]);

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        // Margem automática centraliza sem cortar o topo quando o conteúdo é mais alto que a tela
        className={`card animate-fadeIn relative my-8 w-full p-5 text-left shadow-2xl sm:my-auto sm:p-6 ${size === 'lg' ? 'max-w-2xl' : size === 'sm' ? 'max-w-sm' : 'max-w-md'}`}
      >
        {/* Título e botão de fechar continuam à vista ao rolar */}
        <div className="sticky -top-4 z-20 -mx-5 -mt-5 mb-1 flex items-start justify-between gap-4 rounded-t-2xl bg-surface px-5 pb-3 pt-5 sm:-mx-6 sm:-mt-6 sm:px-6 sm:pt-6">
          <div>
            <h2 id={titleId} className="text-lg font-bold text-ink">
              {title}
            </h2>
            {description && (
              <p id={descId} className="mt-0.5 text-sm text-ink-muted">
                {description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="-mr-1 -mt-1 rounded-lg p-1.5 text-ink-muted transition hover:bg-subtle hover:text-ink"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div data-modal-body>{children}</div>
      </div>
    </div>,
    document.body,
  );
}
