import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, History, KeyRound, Lock, MessageCircle, Pencil, Power, UserPlus } from 'lucide-react';
import { EMPLOYEE_ACCESS } from '@autowash/shared';
import { api } from '../lib/api';
import { addDaysISO, formatDateTime, formatPhone, shopDateISO, todayISO } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { Modal } from '../components/Modal';

interface Member {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: 'ADMIN' | 'MANAGER' | 'ATTENDANT';
  roleLabel: string;
  isOwner: boolean;
  active: boolean;
  pendingFirstAccess: boolean;
  createdAt: string;
  lastActionAt: string | null;
  actionsToday: number;
}

interface Credentials {
  name: string;
  email: string;
  phone: string | null;
  temporaryPassword: string;
  isNew: boolean;
}

interface Activity {
  id: string;
  at: string;
  text: string;
}

const firstName = (name: string) => {
  const first = name.trim().split(/\s+/)[0] ?? '';
  return first.charAt(0) + first.slice(1).toLowerCase();
};

function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

/** "hoje às 14:32", "ontem às 09:10" ou "sex., 27/11 às 18:00" */
function whenLabel(iso: string) {
  const { date, time } = formatDateTime(iso);
  const day = shopDateISO(iso);
  if (day === todayISO()) return `hoje às ${time}`;
  if (day === addDaysISO(todayISO(), -1)) return `ontem às ${time}`;
  return `${date} às ${time}`;
}

/** Equipe: o dono cadastra funcionários, que operam o dia a dia sem mexer em preço nem ver o faturamento */
export default function AdminTeamPage() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Member | null>(null);
  const [activityOf, setActivityOf] = useState<Member | null>(null);
  const [credentials, setCredentials] = useState<Credentials | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const { data: members = [], isLoading, isError } = useQuery({
    queryKey: ['admin', 'team'],
    queryFn: () => api<Member[]>('/admin/team'),
    refetchInterval: 60_000,
  });

  const resetPassword = useMutation({
    mutationFn: (m: Member) => api<{ temporaryPassword: string; email: string }>(`/admin/team/${m.id}/password`, { method: 'POST' }),
    onSuccess: (res, m) => {
      setCredentials({ name: m.name, email: res.email, phone: m.phone, temporaryPassword: res.temporaryPassword, isNew: false });
      queryClient.invalidateQueries({ queryKey: ['admin', 'team'] });
    },
  });

  const setStatus = useMutation({
    mutationFn: ({ m, active }: { m: Member; active: boolean }) => api<{ message: string }>(`/admin/team/${m.id}/status`, { method: 'PATCH', body: { active } }),
    onSuccess: (res) => {
      setNotice(res.message);
      queryClient.invalidateQueries({ queryKey: ['admin', 'team'] });
    },
  });

  const employees = members.filter((m) => !m.isOwner);
  const owners = members.filter((m) => m.isOwner);
  const actionError = resetPassword.error ?? setStatus.error;

  return (
    <div className="animate-fadeIn mx-auto max-w-5xl space-y-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow">Painel</p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">Equipe</h1>
          <p className="mt-1 max-w-xl text-sm text-ink-muted">
            Cadastre quem trabalha com você. O funcionário cuida do pátio, do caixa e dos pedidos sem mexer em preço nem ver o faturamento.
          </p>
        </div>
        <button type="button" onClick={() => setCreating(true)} className="btn-primary">
          <UserPlus className="h-4 w-4" aria-hidden="true" />
          Novo funcionário
        </button>
      </header>

      {isError && (
        <p className="rounded-xl border border-danger/30 bg-danger/10 p-4 text-sm text-danger" role="alert">
          Não foi possível carregar a equipe.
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

      {isLoading && <p className="py-10 text-center text-sm text-ink-muted">Carregando equipe…</p>}

      {!isLoading && (
        <section aria-labelledby="funcionarios" className="space-y-3">
          <h2 id="funcionarios" className="text-sm font-bold uppercase tracking-wider text-ink-muted">
            Funcionários ({employees.filter((m) => m.active).length} ativos)
          </h2>
          {employees.length === 0 ? (
            <div className="card flex flex-col items-center gap-3 p-8 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-accent/15 text-accent-text">
                <UserPlus className="h-6 w-6" aria-hidden="true" />
              </span>
              <p className="font-semibold text-ink">Nenhum funcionário ainda</p>
              <p className="max-w-sm text-sm text-ink-muted">Cadastre com nome e e-mail. O acesso começa com uma senha provisória, trocada no primeiro login.</p>
              <button type="button" onClick={() => setCreating(true)} className="btn-secondary">
                Cadastrar o primeiro
              </button>
            </div>
          ) : (
            <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {employees.map((m) => (
                <MemberCard
                  key={m.id}
                  member={m}
                  onActivity={() => setActivityOf(m)}
                  onEdit={() => setEditing(m)}
                  onPassword={() => {
                    setNotice(null);
                    if (window.confirm(`Gerar uma nova senha provisória para ${firstName(m.name)}? A senha atual para de funcionar.`)) resetPassword.mutate(m);
                  }}
                  onToggle={() => {
                    setNotice(null);
                    if (!m.active) setStatus.mutate({ m, active: true });
                    else if (window.confirm(`Desativar o acesso de ${firstName(m.name)}? O painel fecha na hora. O histórico das ações continua guardado.`)) {
                      setStatus.mutate({ m, active: false });
                    }
                  }}
                  busy={(resetPassword.isPending && resetPassword.variables?.id === m.id) || (setStatus.isPending && setStatus.variables?.m.id === m.id)}
                />
              ))}
            </ul>
          )}
        </section>
      )}

      {owners.length > 0 && (
        <section aria-labelledby="donos" className="space-y-3">
          <h2 id="donos" className="text-sm font-bold uppercase tracking-wider text-ink-muted">
            Acesso completo
          </h2>
          <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {owners.map((m) => (
              <MemberCard key={m.id} member={m} isMe={m.id === user?.id} onActivity={() => setActivityOf(m)} />
            ))}
          </ul>
        </section>
      )}

      <AccessExplainer />

      <CreateMemberModal
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(c) => {
          setCreating(false);
          setNotice(null);
          setCredentials(c);
        }}
      />
      <EditMemberModal member={editing} onClose={() => setEditing(null)} />
      <ActivityModal member={activityOf} onClose={() => setActivityOf(null)} />
      <CredentialsModal credentials={credentials} onClose={() => setCredentials(null)} />
    </div>
  );
}

function MemberCard({
  member: m,
  isMe = false,
  onActivity,
  onEdit,
  onPassword,
  onToggle,
  busy = false,
}: {
  member: Member;
  isMe?: boolean;
  onActivity: () => void;
  onEdit?: () => void;
  onPassword?: () => void;
  onToggle?: () => void;
  busy?: boolean;
}) {
  return (
    <li className={`card flex flex-col gap-3 p-4 ${m.active ? '' : 'bg-subtle'}`}>
      <div className="flex items-start gap-3">
        <span
          className={`flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-sm font-extrabold ${
            m.active ? (m.isOwner ? 'bg-ink text-canvas' : 'bg-accent/20 text-accent-text') : 'bg-line text-ink-muted'
          }`}
          aria-hidden="true"
        >
          {initials(m.name)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="truncate font-bold text-ink">{m.name}</span>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${m.isOwner ? 'bg-ink text-canvas' : 'bg-accent/20 text-accent-text'}`}>{m.roleLabel}</span>
            {isMe && <span className="rounded-full bg-subtle px-2 py-0.5 text-[11px] font-bold text-ink">Você</span>}
            {!m.active && <span className="rounded-full bg-danger/10 px-2 py-0.5 text-[11px] font-bold text-danger">Desativado</span>}
            {m.active && m.pendingFirstAccess && (
              <span className="rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-bold text-warning">Ainda não entrou</span>
            )}
          </p>
          <p className="truncate text-sm text-ink-muted">
            {m.email}
            {m.phone ? ` · ${formatPhone(m.phone)}` : ''}
          </p>
          <p className="mt-1 text-xs text-ink-muted">
            {m.lastActionAt ? (
              <>
                Última ação {whenLabel(m.lastActionAt)}
                {m.actionsToday > 0 && ` · ${m.actionsToday} ${m.actionsToday === 1 ? 'ação' : 'ações'} hoje`}
              </>
            ) : (
              'Ainda não usou o painel'
            )}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 border-t border-line pt-3">
        <button type="button" onClick={onActivity} className="btn-secondary px-3 py-1.5 text-xs" aria-label={`Ver o que ${firstName(m.name)} fez`}>
          <History className="h-3.5 w-3.5" aria-hidden="true" />
          Atividade
        </button>
        {onEdit && (
          <button type="button" onClick={onEdit} className="btn-secondary px-3 py-1.5 text-xs" aria-label={`Editar ${firstName(m.name)}`}>
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            Editar
          </button>
        )}
        {onPassword && m.active && (
          <button type="button" onClick={onPassword} disabled={busy} className="btn-secondary px-3 py-1.5 text-xs" aria-label={`Nova senha provisória para ${firstName(m.name)}`}>
            <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
            Nova senha
          </button>
        )}
        {onToggle && (
          <button
            type="button"
            onClick={onToggle}
            disabled={busy}
            className={`${m.active ? 'btn-danger' : 'btn-secondary'} px-3 py-1.5 text-xs sm:ml-auto`}
            aria-label={`${m.active ? 'Desativar' : 'Reativar'} o acesso de ${firstName(m.name)}`}
          >
            <Power className="h-3.5 w-3.5" aria-hidden="true" />
            {m.active ? 'Desativar' : 'Reativar'}
          </button>
        )}
      </div>
    </li>
  );
}

/** O que o acesso de funcionário libera e o que fica só com o dono */
function AccessExplainer() {
  return (
    <section aria-labelledby="permissoes" className="card space-y-4 p-5">
      <div>
        <h2 id="permissoes" className="font-bold text-ink">
          O que o funcionário pode fazer
        </h2>
        <p className="mt-1 text-sm text-ink-muted">Cada ação fica registrada na Atividade, com dia e hora.</p>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {EMPLOYEE_ACCESS.map((block) => (
          <div key={block.area} className="space-y-3 rounded-xl bg-subtle p-4">
            <h3 className="text-sm font-extrabold text-ink">{block.area}</h3>
            <ul className="space-y-1.5" aria-label={`${block.area}: pode`}>
              {block.can.map((item) => (
                <li key={item} className="flex items-start gap-2 text-sm text-ink">
                  <Check className="mt-0.5 h-4 w-4 flex-shrink-0 text-success" aria-hidden="true" />
                  <span>
                    <span className="sr-only">Pode: </span>
                    {item}
                  </span>
                </li>
              ))}
            </ul>
            <ul className="space-y-1.5 border-t border-line pt-3" aria-label={`${block.area}: só o dono`}>
              {block.cannot.map((item) => (
                <li key={item} className="flex items-start gap-2 text-sm text-ink-muted">
                  <Lock className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
                  <span>
                    <span className="sr-only">Só o dono: </span>
                    {item}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

function CreateMemberModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (c: Credentials) => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');

  useEffect(() => {
    if (open) {
      setName('');
      setEmail('');
      setPhone('');
    }
  }, [open]);

  const create = useMutation({
    mutationFn: () =>
      api<{ member: Member; temporaryPassword: string }>('/admin/team', {
        method: 'POST',
        body: { name: name.trim(), email: email.trim(), phone: phone.replace(/\D/g, '') || null },
      }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'team'] });
      onCreated({ name: res.member.name, email: res.member.email ?? email, phone: res.member.phone, temporaryPassword: res.temporaryPassword, isNew: true });
    },
  });

  useEffect(() => {
    if (open) create.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return (
    <Modal open={open} onClose={onClose} title="Novo funcionário" description="O acesso começa com uma senha provisória, trocada no primeiro login.">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
        className="space-y-3.5"
      >
        {create.error && (
          <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger" role="alert">
            {create.error.message}
          </p>
        )}
        <div>
          <label htmlFor="tm-name" className="label">
            Nome completo
          </label>
          <input id="tm-name" required minLength={3} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} className="field field-caps" />
        </div>
        <div>
          <label htmlFor="tm-email" className="label">
            E-mail para entrar
          </label>
          <input id="tm-email" type="email" required autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} className="field" aria-describedby="tm-email-hint" />
          <p id="tm-email-hint" className="mt-1 text-xs text-ink-muted">
            Precisa ser diferente de um e-mail já usado como cliente no app.
          </p>
        </div>
        <div>
          <label htmlFor="tm-phone" className="label">
            Celular (WhatsApp) <span className="font-normal text-ink-muted">(opcional)</span>
          </label>
          <input id="tm-phone" type="tel" autoComplete="off" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="51 99999-8888" className="field" aria-describedby="tm-phone-hint" />
          <p id="tm-phone-hint" className="mt-1 text-xs text-ink-muted">
            Com o celular, dá para mandar o acesso pelo WhatsApp num toque.
          </p>
        </div>
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} className="btn-secondary">
            Cancelar
          </button>
          <button type="submit" disabled={create.isPending} className="btn-primary">
            {create.isPending ? 'Cadastrando…' : 'Cadastrar e gerar senha'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function accessMessage(c: Credentials) {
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
function CredentialsModal({ credentials: c, onClose }: { credentials: Credentials | null; onClose: () => void }) {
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

function EditMemberModal({ member, onClose }: { member: Member | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');

  useEffect(() => {
    if (member) {
      setName(member.name);
      setPhone(member.phone ? formatPhone(member.phone) : '');
    }
  }, [member]);

  const save = useMutation({
    mutationFn: () => api(`/admin/team/${member!.id}`, { method: 'PUT', body: { name: name.trim(), phone: phone.replace(/\D/g, '') || null } }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'team'] });
      onClose();
    },
  });

  useEffect(() => {
    save.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [member?.id]);

  if (!member) return null;
  return (
    <Modal open onClose={onClose} title={`Editar ${firstName(member.name)}`} description={`E-mail de acesso: ${member.email ?? ''}`}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        className="space-y-3.5"
      >
        {save.error && (
          <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger" role="alert">
            {save.error.message}
          </p>
        )}
        <div>
          <label htmlFor="te-name" className="label">
            Nome completo
          </label>
          <input id="te-name" required minLength={3} value={name} onChange={(e) => setName(e.target.value)} className="field field-caps" />
        </div>
        <div>
          <label htmlFor="te-phone" className="label">
            Celular (WhatsApp) <span className="font-normal text-ink-muted">(opcional)</span>
          </label>
          <input id="te-phone" type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className="field" />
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

/** Linha do tempo do que a pessoa fez no painel, agrupada por dia */
function ActivityModal({ member, onClose }: { member: Member | null; onClose: () => void }) {
  const { data = [], isLoading, isError } = useQuery({
    queryKey: ['admin', 'team', member?.id, 'activity'],
    queryFn: () => api<Activity[]>(`/admin/team/${member!.id}/activity`),
    enabled: Boolean(member),
  });
  if (!member) return null;

  const groups: { day: string; label: string; items: Activity[] }[] = [];
  for (const item of data) {
    const day = shopDateISO(item.at);
    let group = groups.find((g) => g.day === day);
    if (!group) {
      const label = day === todayISO() ? 'Hoje' : day === addDaysISO(todayISO(), -1) ? 'Ontem' : formatDateTime(item.at).date;
      group = { day, label, items: [] };
      groups.push(group);
    }
    group.items.push(item);
  }

  return (
    <Modal open onClose={onClose} title={`Atividade de ${firstName(member.name)}`} description="As últimas ações no painel, da mais recente para a mais antiga." size="lg">
      {isLoading && <p className="py-6 text-center text-sm text-ink-muted">Carregando…</p>}
      {isError && (
        <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger" role="alert">
          Não foi possível carregar a atividade.
        </p>
      )}
      {!isLoading && !isError && data.length === 0 && <p className="py-6 text-center text-sm text-ink-muted">Nenhuma ação registrada ainda.</p>}
      <div className="max-h-[60vh] space-y-4 overflow-y-auto pr-1" tabIndex={0} role="region" aria-label="Lista de ações">
        {groups.map((g) => (
          <section key={g.day} aria-label={g.label}>
            <h3 className="mb-1.5 text-xs font-bold uppercase tracking-wider text-ink-muted">{g.label}</h3>
            <ol className="space-y-1">
              {g.items.map((item) => (
                <li key={item.id} className="flex items-start gap-3 rounded-lg px-2 py-1.5 text-sm hover:bg-subtle">
                  <span className="w-12 flex-shrink-0 font-mono text-xs leading-5 text-ink-muted">{formatDateTime(item.at).time}</span>
                  <span className="text-ink">{item.text}</span>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
      <div className="mt-4 flex justify-end">
        <button type="button" onClick={onClose} className="btn-secondary">
          Fechar
        </button>
      </div>
    </Modal>
  );
}
