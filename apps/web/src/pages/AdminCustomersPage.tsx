import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, KeyRound, Pencil, Search, Trash2 } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { formatDateShort, formatPhone } from '../lib/format';
import { Modal } from '../components/Modal';
import { Credentials, CredentialsModal } from '../components/CredentialsModal';

interface Customer {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  createdAt: string;
  situation: { key: 'ACTIVE' | 'INACTIVE' | 'NO_ACCESS' | 'PENDING_EMAIL' | 'TEMP_PASSWORD' | 'INCOMPLETE'; label: string };
}

interface CustomerPage {
  total: number;
  page: number;
  pageSize: number;
  customers: Customer[];
}

const firstName = (name: string) => {
  const first = name.trim().split(/\s+/)[0] ?? '';
  return first.charAt(0) + first.slice(1).toLowerCase();
};

const BADGE: Record<Customer['situation']['key'], string> = {
  ACTIVE: 'bg-success/10 text-success',
  TEMP_PASSWORD: 'bg-warning/15 text-warning',
  PENDING_EMAIL: 'bg-warning/15 text-warning',
  INCOMPLETE: 'bg-warning/15 text-warning',
  NO_ACCESS: 'bg-subtle text-ink-muted',
  INACTIVE: 'bg-danger/10 text-danger',
};

/** Clientes do app: o dono confere a conta, corrige os dados e gera uma senha provisória quando o cliente precisa */
export default function AdminCustomersPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [credentials, setCredentials] = useState<Credentials | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(search.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [search]);

  const { data, isLoading, isError, isFetching } = useQuery({
    queryKey: ['admin', 'customers', debounced, page],
    queryFn: () => api<CustomerPage>(`/admin/customers?q=${encodeURIComponent(debounced)}&page=${page}`),
    placeholderData: keepPreviousData,
  });

  const resetPassword = useMutation({
    mutationFn: (c: Customer) => api<{ email: string; temporaryPassword: string }>(`/admin/customers/${c.id}/password`, { method: 'POST' }),
    onSuccess: (res, c) => {
      setCredentials({ name: c.name, email: res.email, phone: c.phone, temporaryPassword: res.temporaryPassword, isNew: false, client: true });
      queryClient.invalidateQueries({ queryKey: ['admin', 'customers'] });
    },
  });

  const remove = useMutation({
    mutationFn: (c: Customer) => api<{ message: string }>(`/admin/customers/${c.id}`, { method: 'DELETE' }),
    onSuccess: (res) => {
      setNotice(res.message);
      queryClient.invalidateQueries({ queryKey: ['admin', 'customers'] });
    },
  });
  const actionError = resetPassword.error ?? remove.error;

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="animate-fadeIn mx-auto max-w-5xl space-y-6">
      <header>
        <p className="eyebrow">Painel</p>
        <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">Clientes</h1>
        <p className="mt-1 max-w-xl text-sm text-ink-muted">
          Quem tem conta no app (a mesma conta serve para a conveniência e para a estética). Corrija os dados, gere uma senha provisória quando o cliente esquecer a dele ou exclua a conta.
        </p>
      </header>

      <div className="relative">
        <label htmlFor="cl-search" className="sr-only">
          Buscar cliente
        </label>
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" aria-hidden="true" />
        <input
          id="cl-search"
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar por nome, e-mail ou celular"
          autoComplete="off"
          className="field pl-10"
        />
      </div>

      {isError && (
        <p className="rounded-xl border border-danger/30 bg-danger/10 p-4 text-sm text-danger" role="alert">
          Não foi possível carregar os clientes.
        </p>
      )}
      {notice && (
        <p className="rounded-xl border border-success/30 bg-success/10 p-3 text-sm text-success" role="status">
          {notice}
        </p>
      )}
      {actionError && (
        <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger" role="alert">
          {actionError.message}
        </p>
      )}
      {isLoading && <p className="py-10 text-center text-sm text-ink-muted">Carregando clientes…</p>}

      {data && (
        <section aria-labelledby="cl-lista" className="space-y-3">
          <h2 id="cl-lista" className="text-sm font-bold uppercase tracking-wider text-ink-muted" aria-live="polite">
            {debounced ? `${data.total} ${data.total === 1 ? 'cliente encontrado' : 'clientes encontrados'}` : `${data.total} ${data.total === 1 ? 'cliente' : 'clientes'}`}
          </h2>
          {data.customers.length === 0 ? (
            <p className="card p-8 text-center text-sm text-ink-muted">{debounced ? 'Nenhum cliente com essa busca.' : 'Nenhum cliente ainda.'}</p>
          ) : (
            <ul className={`grid grid-cols-1 gap-3 lg:grid-cols-2 ${isFetching ? 'opacity-70' : ''}`}>
              {data.customers.map((c) => (
                <li key={c.id} className="card flex min-w-0 flex-col gap-3 p-4">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="min-w-0 break-words font-bold text-ink">{c.name}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${BADGE[c.situation.key]}`}>{c.situation.label}</span>
                    </p>
                    <p className="break-all text-sm text-ink-muted">{c.email ?? 'Sem e-mail'}</p>
                    <p className="text-sm text-ink-muted">
                      {c.phone ? formatPhone(c.phone) : 'Sem celular'} · desde {formatDateShort(c.createdAt)}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2 border-t border-line pt-3">
                    <button type="button" onClick={() => setEditing(c)} className="btn-secondary px-3 py-1.5 text-xs" aria-label={`Editar ${firstName(c.name)}`}>
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      Editar
                    </button>
                    {c.email && c.situation.key !== 'INACTIVE' && (
                      <button
                        type="button"
                        disabled={resetPassword.isPending && resetPassword.variables?.id === c.id}
                        onClick={() => {
                          resetPassword.reset();
                          remove.reset();
                          setNotice(null);
                          if (window.confirm(`Gerar uma senha provisória para ${firstName(c.name)}? A senha atual para de funcionar e, ao entrar, o cliente cria uma nova.`)) {
                            resetPassword.mutate(c);
                          }
                        }}
                        className="btn-secondary px-3 py-1.5 text-xs"
                        aria-label={`Nova senha provisória para ${firstName(c.name)}`}
                      >
                        <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                        Nova senha
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={remove.isPending && remove.variables?.id === c.id}
                      onClick={() => {
                        resetPassword.reset();
                        remove.reset();
                        setNotice(null);
                        if (
                          window.confirm(
                            `Excluir ${firstName(c.name)}? A conta sai do app e os dados pessoais são apagados. Se já comprou ou agendou, os pedidos e agendamentos continuam nos relatórios. Não dá para desfazer.`,
                          )
                        ) {
                          remove.mutate(c);
                        }
                      }}
                      className="btn-danger px-3 py-1.5 text-xs sm:ml-auto"
                      aria-label={`Excluir ${firstName(c.name)}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Excluir
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {pages > 1 && (
            <nav aria-label="Páginas de clientes" className="flex items-center justify-between gap-3 pt-1">
              <button type="button" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1} className="btn-secondary px-3 py-1.5 text-sm">
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                Anterior
              </button>
              <span className="text-sm text-ink-muted">
                Página {page} de {pages}
              </span>
              <button type="button" onClick={() => setPage((p) => Math.min(pages, p + 1))} disabled={page >= pages} className="btn-secondary px-3 py-1.5 text-sm">
                Próxima
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </nav>
          )}
        </section>
      )}

      <EditCustomerModal customer={editing} onClose={() => setEditing(null)} />
      <CredentialsModal credentials={credentials} onClose={() => setCredentials(null)} />
    </div>
  );
}

function EditCustomerModal({ customer, onClose }: { customer: Customer | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');

  useEffect(() => {
    if (customer) {
      setName(customer.name);
      setEmail(customer.email ?? '');
      setPhone(customer.phone ? formatPhone(customer.phone) : '');
    }
  }, [customer]);

  const save = useMutation({
    mutationFn: () =>
      api(`/admin/customers/${customer!.id}`, {
        method: 'PUT',
        body: { name: name.trim(), email: email.trim(), phone: phone.replace(/\D/g, '') || null },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'customers'] });
      onClose();
    },
  });

  useEffect(() => {
    save.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customer?.id]);

  if (!customer) return null;
  const fieldError = (field: string) => (save.error instanceof ApiError ? save.error.fieldError(field) : undefined);
  const describe = (id: string, hint?: string) => [hint ? `${id}-hint` : '', fieldError(id.replace('ce-', '')) ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined;

  return (
    <Modal open onClose={onClose} title={`Editar ${firstName(customer.name)}`} description="A senha e o CPF não mudam por aqui.">
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        className="space-y-3.5"
      >
        {save.error && !(save.error instanceof ApiError && save.error.fieldErrors.length > 0) && (
          <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger" role="alert">
            {save.error.message}
          </p>
        )}
        <div>
          <label htmlFor="ce-name" className="label">
            Nome completo
          </label>
          <input id="ce-name" required minLength={3} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} className="field field-caps" aria-invalid={fieldError('name') ? true : undefined} aria-describedby={describe('ce-name')} />
          {fieldError('name') && <p id="ce-name-error" className="mt-1 text-xs font-medium text-danger">{fieldError('name')}</p>}
        </div>
        <div>
          <label htmlFor="ce-email" className="label">
            E-mail para entrar
          </label>
          <input id="ce-email" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} className="field" aria-invalid={fieldError('email') ? true : undefined} aria-describedby={describe('ce-email', 'hint')} />
          <p id="ce-email-hint" className="mt-1 text-xs text-ink-muted">
            Se mudar, o cliente passa a entrar com o e-mail novo.
          </p>
          {fieldError('email') && <p id="ce-email-error" className="mt-1 text-xs font-medium text-danger">{fieldError('email')}</p>}
        </div>
        <div>
          <label htmlFor="ce-phone" className="label">
            Celular (WhatsApp)
          </label>
          <input id="ce-phone" type="tel" inputMode="tel" autoComplete="off" value={phone} onChange={(e) => setPhone(e.target.value)} className="field" aria-invalid={fieldError('phone') ? true : undefined} aria-describedby={describe('ce-phone')} />
          {fieldError('phone') && <p id="ce-phone-error" className="mt-1 text-xs font-medium text-danger">{fieldError('phone')}</p>}
        </div>
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} className="btn-secondary">
            Cancelar
          </button>
          <button type="submit" disabled={save.isPending} className="btn-primary">
            {save.isPending ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
