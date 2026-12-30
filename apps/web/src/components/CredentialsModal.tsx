import { useEffect, useState } from 'react';
import { Check, Copy, MessageCircle } from 'lucide-react';
import { Modal } from './Modal';

/** Acesso com senha provisória: de funcionário (painel) ou de cliente (app) */
export interface Credentials {
  name: string;
  email: string;
  phone: string | null;
  temporaryPassword: string;
  isNew: boolean;
  client?: boolean;
}

const firstName = (name: string) => {
  const first = name.trim().split(/\s+/)[0] ?? '';
  return first.charAt(0) + first.slice(1).toLowerCase();
};

function accessMessage(c: Credentials) {
  if (c.client) {
    return [
      `Olá, ${firstName(c.name)}! Aqui está sua senha provisória do app do Studio 85.`,
      '',
      `Acesse: ${window.location.origin}`,
      `E-mail: ${c.email}`,
      `Senha provisória: ${c.temporaryPassword}`,
      '',
      'Ao entrar, você cria uma senha só sua.',
    ].join('\n');
  }
  return [
    c.isNew
      ? `Olá, ${firstName(c.name)}! Seu acesso ao painel do Studio 85 está pronto.`
      : `Olá, ${firstName(c.name)}! Aqui está sua nova senha provisória do painel do Studio 85.`,
    '',
    `Acesse: ${window.location.origin}`,
    `E-mail: ${c.email}`,
    `Senha provisória: ${c.temporaryPassword}`,
    '',
    'No primeiro acesso você cria a sua própria senha.',
  ].join('\n');
}

/** Senha provisória: aparece uma única vez, pronta para copiar ou mandar no WhatsApp */
export function CredentialsModal({ credentials: c, onClose }: { credentials: Credentials | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => setCopied(false), [c]);
  if (!c) return null;
  const digits = (c.phone ?? '').replace(/\D/g, '');
  const waPhone = digits.length === 10 || digits.length === 11 ? `55${digits}` : digits;

  return (
    <Modal open onClose={onClose} title={c.isNew ? 'Funcionário cadastrado' : 'Nova senha provisória'}>
      <div className="space-y-4">
        <p className="rounded-xl border border-success/30 bg-success/10 p-3 text-sm text-success" role="status">
          Esta senha aparece só agora. Envie para {firstName(c.name)}: no primeiro acesso, ela é trocada por uma senha própria.
        </p>
        <dl className="space-y-1.5 rounded-xl bg-subtle p-4 text-sm">
          <div className="flex flex-wrap justify-between gap-x-3">
            <dt className="text-ink-muted">E-mail</dt>
            <dd className="break-all font-semibold text-ink">{c.email}</dd>
          </div>
          <div className="flex flex-wrap justify-between gap-x-3">
            <dt className="text-ink-muted">Senha provisória</dt>
            <dd className="font-mono text-lg font-bold tracking-wider text-ink">{c.temporaryPassword}</dd>
          </div>
        </dl>
        <div className="flex flex-col gap-2 sm:flex-row">
          <button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(accessMessage(c));
                setCopied(true);
              } catch {
                setCopied(false);
              }
            }}
            className="btn-secondary flex-1"
          >
            {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
            {copied ? 'Mensagem copiada' : 'Copiar mensagem'}
          </button>
          {waPhone && (
            <a href={`https://wa.me/${waPhone}?text=${encodeURIComponent(accessMessage(c))}`} target="_blank" rel="noopener noreferrer" className="btn-primary flex-1">
              <MessageCircle className="h-4 w-4" aria-hidden="true" />
              Enviar no WhatsApp
              <span className="sr-only"> (abre em nova aba)</span>
            </a>
          )}
        </div>
        <div className="flex justify-end">
          <button type="button" onClick={onClose} className="btn-secondary">
            Fechar
          </button>
        </div>
      </div>
    </Modal>
  );
}
