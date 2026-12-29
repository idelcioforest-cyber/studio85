import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Car, ChevronRight, ClipboardList, LogOut, MapPin, MessageCircle, Receipt, Save } from 'lucide-react';
import { useAuth, ProfileData } from '../context/AuthContext';
import { api, ApiError } from '../lib/api';
import { formatPhone, whatsappLink } from '../lib/format';

const PROFILE_KEY = ['auth', 'profile'] as const;

/** "Meus dados": o cliente confere e corrige o que vai nos pedidos, nos pagamentos e nos agendamentos */
export default function MyDataPage() {
  const { updateProfile, logout } = useAuth();
  const queryClient = useQueryClient();
  const { data: profile, isLoading, isError } = useQuery({ queryKey: PROFILE_KEY, queryFn: () => api<ProfileData>('/auth/profile') });
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [cpf, setCpf] = useState('');
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    if (!profile) return;
    setName(profile.name);
    setPhone(formatPhone(profile.phone));
    setCpf('');
  }, [profile]);

  const save = useMutation({
    mutationFn: () => {
      const digits = cpf.replace(/\D/g, '');
      return updateProfile({ name, phone: phone.replace(/\D/g, ''), ...(profile && !profile.cpf && digits ? { cpf: digits } : {}) });
    },
    onMutate: () => setSaved(null),
    onSuccess: (result) => {
      setSaved(result.message);
      queryClient.setQueryData(PROFILE_KEY, result.profile);
      // A sacola pede CPF e celular quando faltam: com os dados novos ela confere de novo
      queryClient.invalidateQueries({ queryKey: ['store'] });
    },
  });
  const fieldError = (field: string) => (save.error instanceof ApiError ? save.error.fieldError(field) : undefined);
  const digitsOf = (v: string) => v.replace(/\D/g, '');
  const changed = profile && (name.trim() !== profile.name || digitsOf(phone) !== digitsOf(formatPhone(profile.phone)) || digitsOf(cpf) !== '');

  const shortcuts = [
    { to: '/loja/pedidos', label: 'Meus pedidos da conveniência', icon: Receipt },
    { to: '/meus-agendamentos', label: 'Meus agendamentos de lavagem', icon: ClipboardList },
    { to: '/garagem', label: 'Meus carros', icon: Car },
    { to: '/enderecos', label: 'Endereços para buscar o carro', icon: MapPin },
  ];

  return (
    <div className="animate-fadeIn mx-auto max-w-2xl space-y-6">
      <header>
        <h1 className="text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">Meus dados</h1>
        <p className="mt-1 text-sm text-ink-muted">Confira se está tudo certo. São esses dados que vão nos seus pedidos, pagamentos e agendamentos.</p>
      </header>

      {isLoading && <p className="py-10 text-center text-sm text-ink-muted">Carregando seus dados…</p>}
      {isError && (
        <p className="rounded-xl border border-danger/30 bg-danger/10 p-4 text-sm text-danger" role="alert">
          Não foi possível carregar seus dados. Tente de novo em instantes.
        </p>
      )}

      {profile && (
        <form
          className="card space-y-4 p-5 sm:p-6"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          {save.error && !(save.error instanceof ApiError && save.error.fieldErrors.length > 0) && (
            <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger" role="alert">
              {save.error.message}
            </p>
          )}
          {saved && (
            <p className="rounded-xl border border-success/30 bg-success/10 p-3 text-sm font-semibold text-success" role="status">
              {saved}
            </p>
          )}

          <Field id="md-name" label="Nome completo" error={fieldError('name')}>
            <input id="md-name" autoComplete="name" required value={name} onChange={(e) => setName(e.target.value)} className="field" />
          </Field>

          <Field id="md-phone" label="Celular (WhatsApp)" hint="Com DDD. É por ele que avisamos do pedido e da lavagem." error={fieldError('phone')}>
            <input id="md-phone" type="tel" inputMode="tel" autoComplete="tel-national" required value={phone} onChange={(e) => setPhone(e.target.value)} className="field" />
          </Field>

          <dl className="space-y-4">
            <div>
              <dt className="label">E-mail</dt>
              <dd>
                <p className="break-all rounded-xl border border-line bg-subtle px-3.5 py-2.5 text-sm text-ink">{profile.email}</p>
                <p className="mt-1 text-xs text-ink-muted">É o e-mail que você usa para entrar. Para trocar, fale com o Studio 85.</p>
              </dd>
            </div>
            {profile.cpf && (
              <div>
                <dt className="label">CPF</dt>
                <dd>
                  <p className="rounded-xl border border-line bg-subtle px-3.5 py-2.5 font-mono text-sm text-ink">{profile.cpf}</p>
                  <p className="mt-1 text-xs text-ink-muted">Por segurança, mostramos só uma parte. Para corrigir, fale com o Studio 85.</p>
                </dd>
              </div>
            )}
          </dl>

          {!profile.cpf && (
            <Field id="md-cpf" label="CPF" hint="Opcional aqui, mas o pagamento pelo app pede." error={fieldError('cpf')}>
              <input id="md-cpf" inputMode="numeric" autoComplete="off" value={cpf} onChange={(e) => setCpf(e.target.value)} placeholder="000.000.000-00" className="field" />
            </Field>
          )}

          <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
            <a
              href={whatsappLink('Olá! Preciso corrigir um dado da minha conta no app do Studio 85.')}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink hover:text-accent-text"
            >
              <MessageCircle className="h-4 w-4" aria-hidden="true" />
              Falar com o Studio 85
            </a>
            <button type="submit" disabled={save.isPending || !changed} className="btn-primary">
              <Save className="h-4 w-4" aria-hidden="true" />
              {save.isPending ? 'Salvando…' : 'Salvar'}
            </button>
          </div>
        </form>
      )}

      <nav aria-label="Atalhos da conta" className="card divide-y divide-line">
        {shortcuts.map((s) => (
          <Link key={s.to} to={s.to} className="flex items-center gap-3 px-5 py-3.5 text-sm font-semibold text-ink transition hover:bg-subtle">
            <s.icon className="h-5 w-5 text-ink-muted" aria-hidden="true" />
            <span className="flex-1">{s.label}</span>
            <ChevronRight className="h-4 w-4 text-ink-muted" aria-hidden="true" />
          </Link>
        ))}
      </nav>

      <button type="button" onClick={logout} className="btn-secondary w-full">
        <LogOut className="h-4 w-4" aria-hidden="true" />
        Sair da conta
      </button>
    </div>
  );
}

function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string; children: React.ReactElement }) {
  const describedBy = [hint && !error ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined;
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      {React.cloneElement(children, { 'aria-invalid': error ? true : undefined, 'aria-describedby': describedBy })}
      {hint && !error && (
        <p id={`${id}-hint`} className="mt-1 text-xs text-ink-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="mt-1 text-xs font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
