import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Routes, Route, Link, NavLink, Navigate, useLocation } from 'react-router-dom';
import { pageMeta } from '@autowash/shared';
import {
  Sparkles,
  Car,
  Settings,
  Sun,
  Moon,
  LogIn,
  LogOut,
  CalendarDays,
  ClipboardList,
  Layers,
  ArrowUpDown,
  DollarSign,
  MessageCircle,
  Repeat,
  Megaphone,
  Gauge,
  Home,
  ShoppingBag,
  Package,
  Boxes,
  Bike,
  Ticket,
  BarChart3,
  Receipt,
  Users,
  UserRound,
  Contact,
  type LucideIcon,
} from 'lucide-react';
import { track } from './lib/analytics';
import { api } from './lib/api';
import { useAuth } from './context/AuthContext';
import { AuthModal } from './components/AuthModal';
import { CompleteProfileModal } from './components/CompleteProfileModal';
import { InstallBanner, InstallAppLink } from './components/InstallApp';
import { whatsappLink, WHATSAPP_DISPLAY, SHOP_ADDRESS, SHOP_MAPS_URL } from './lib/format';
import CatalogPage from './pages/CatalogPage';
import AgendaPage from './pages/AgendaPage';
import VehiclesPage from './pages/VehiclesPage';
import AddressesPage from './pages/AddressesPage';
import MyDataPage from './pages/MyDataPage';
import AdminPatioPage from './pages/AdminPatioPage';
import AdminAgendaPage from './pages/AdminAgendaPage';
import AdminServicesPage from './pages/AdminServicesPage';
import AdminFinanceiroPage from './pages/AdminFinanceiroPage';
import AdminPagamentosPage from './pages/AdminPagamentosPage';
import AdminReceitaPage from './pages/AdminReceitaPage';
import AdminSettingsPage from './pages/AdminSettingsPage';
import AdminAssinaturasPage from './pages/AdminAssinaturasPage';
import AdminAvisosPage from './pages/AdminAvisosPage';
import SuperAdminPage from './pages/SuperAdminPage';
import SubscriptionSetupPage from './pages/SubscriptionSetupPage';
import ClientAppointmentsPage from './pages/ClientAppointmentsPage';
import LegalPage from './pages/LegalPage';
import WelcomePage from './pages/WelcomePage';
import StorePage from './pages/StorePage';
import StoreCartPage from './pages/StoreCartPage';
import StoreOrdersPage from './pages/StoreOrdersPage';
import StoreOrderPage from './pages/StoreOrderPage';
import CourierPage from './pages/CourierPage';
import AdminStoreDashboardPage from './pages/admin-store/AdminStoreDashboardPage';
import AdminStoreOrdersPage from './pages/admin-store/AdminStoreOrdersPage';
import AdminStoreProductsPage from './pages/admin-store/AdminStoreProductsPage';
import AdminStoreStockPage from './pages/admin-store/AdminStoreStockPage';
import AdminStoreRegisterPage from './pages/admin-store/AdminStoreRegisterPage';
import AdminStoreDeliveryPage from './pages/admin-store/AdminStoreDeliveryPage';
import AdminStoreCouponsPage from './pages/admin-store/AdminStoreCouponsPage';
import AdminStoreSettingsPage from './pages/admin-store/AdminStoreSettingsPage';
import AdminTeamPage from './pages/AdminTeamPage';
import AdminCustomersPage from './pages/AdminCustomersPage';

const THEME_STORAGE_KEY = 'studio85_theme';

interface NavItem {
  to: string;
  label: string;
  shortLabel: string;
  icon: LucideIcon;
}

function readInitialTheme(): boolean {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    if (stored) return stored === 'dark';
  } catch {
    // ignora
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

/** Título e descrição da aba acompanham a página (o HTML inicial já vem certo do servidor) */
function RouteMeta() {
  const { pathname } = useLocation();
  useEffect(() => {
    const meta = pageMeta(pathname);
    document.title = meta.title;
    document.querySelector('meta[name="description"]')?.setAttribute('content', meta.description);
  }, [pathname]);
  return null;
}

export default function App() {
  const { pathname } = useLocation();
  // Tela do entregador: link próprio, sem o menu do site
  if (pathname.startsWith('/entregador/')) {
    return (
      <Routes>
        <Route path="/entregador/:token" element={<CourierPage />} />
      </Routes>
    );
  }
  return <Shell />;
}

function Shell() {
  const { pathname } = useLocation();
  const { user, isLoggedIn, isAdmin, isEmployee, isStaff, isSuperAdmin, logout, openAuthModal } = useAuth();
  // Painel em dois módulos separados: estética automotiva e conveniência
  // A Plataforma mostra primeiro a conveniência: fica no módulo dela
  const storeModule = isStaff && (pathname.startsWith('/admin/loja') || pathname.startsWith('/plataforma'));
  // Funcionário não vê o painel de vendas: a conveniência abre direto nos pedidos
  const storeHome = isAdmin ? '/admin/loja' : '/admin/loja/pedidos';
  // A conveniência vem primeiro: depois do login a equipe cai nela e o cliente cai na loja
  const staffHome = storeHome;
  const { data: storeBoard } = useQuery({
    queryKey: ['admin', 'store', 'board'],
    queryFn: () => api<{ orders: { status: string }[] }>('/admin/store/orders'),
    enabled: isStaff,
    // Nas telas da conveniência os próprios pedidos já se atualizam; nas outras (Plataforma também) o aviso confere sozinho
    refetchInterval: pathname.startsWith('/admin/loja') ? false : 15_000,
  });
  const newStoreOrders = storeBoard?.orders.filter((o) => o.status === 'PLACED').length ?? 0;
  // Menu de cima só a partir de 1280 px para o painel e para quem está logado (mais itens)
  const wideNav = isStaff || isLoggedIn;

  // Medição anônima: conta a visita (a equipe da estética automotiva não conta). Espera o login carregar.
  useEffect(() => {
    if (isStaff) return;
    const timer = setTimeout(() => track('visit'), 1500);
    return () => clearTimeout(timer);
  }, [isStaff]);
  // E o que olhou: a conveniência ou a estética automotiva (para ver o que mais chama atenção)
  useEffect(() => {
    if (isStaff) return;
    const area = pathname.startsWith('/loja') ? 'store_view' : /^\/(servicos|agenda|meus-agendamentos)/.test(pathname) ? 'wash_view' : null;
    if (!area) return;
    const timer = setTimeout(() => track(area), 1500);
    return () => clearTimeout(timer);
  }, [pathname, isStaff]);
  // Assinaturas só aparecem no painel quando o dono libera (o site público nunca fica sabendo)
  const { data: adminSettings } = useQuery({
    queryKey: ['admin', 'settings'],
    queryFn: () => api<{ subscriptionsEnabled: boolean }>('/settings/admin'),
    enabled: isAdmin,
  });
  const [darkMode, setDarkMode] = useState<boolean>(readInitialTheme);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, darkMode ? 'dark' : 'light');
    } catch {
      // ignora
    }
  }, [darkMode]);

  let navLinks: NavItem[];
  if (storeModule && isEmployee) {
    navLinks = [
      { to: '/admin/loja/caixa', label: 'Caixa', shortLabel: 'Caixa', icon: DollarSign },
      { to: '/admin/loja/pedidos', label: 'Pedidos', shortLabel: 'Pedidos', icon: Receipt },
      { to: '/admin/loja/produtos', label: 'Produtos', shortLabel: 'Produtos', icon: Package },
      { to: '/admin/loja/estoque', label: 'Estoque', shortLabel: 'Estoque', icon: Boxes },
    ];
  } else if (storeModule) {
    navLinks = [
      { to: '/admin/loja', label: 'Painel', shortLabel: 'Painel', icon: BarChart3 },
      { to: '/admin/loja/caixa', label: 'Caixa', shortLabel: 'Caixa', icon: DollarSign },
      { to: '/admin/loja/pedidos', label: 'Pedidos', shortLabel: 'Pedidos', icon: Receipt },
      { to: '/admin/loja/produtos', label: 'Produtos', shortLabel: 'Produtos', icon: Package },
      { to: '/admin/loja/estoque', label: 'Estoque', shortLabel: 'Estoque', icon: Boxes },
      { to: '/admin/loja/entregas', label: 'Entregas', shortLabel: 'Entregas', icon: Bike },
      { to: '/admin/loja/cupons', label: 'Cupons', shortLabel: 'Cupons', icon: Ticket },
      { to: '/admin/loja/ajustes', label: 'Ajustes', shortLabel: 'Ajustes', icon: Settings },
    ];
  } else if (isAdmin) {
    navLinks = [
      { to: '/admin/patio', label: 'Pátio', shortLabel: 'Pátio', icon: ArrowUpDown },
      { to: '/admin/agenda', label: 'Agenda', shortLabel: 'Agenda', icon: CalendarDays },
      { to: '/admin/servicos', label: 'Serviços', shortLabel: 'Serviços', icon: Layers },
      { to: '/admin/financeiro', label: 'Caixa', shortLabel: 'Caixa', icon: DollarSign },
      ...(adminSettings?.subscriptionsEnabled
        ? [{ to: '/admin/assinaturas', label: 'Assinaturas', shortLabel: 'Planos', icon: Repeat }]
        : []),
      { to: '/admin/avisos', label: 'Avisos', shortLabel: 'Avisos', icon: Megaphone },
      { to: '/admin/configuracoes', label: 'Configurações', shortLabel: 'Ajustes', icon: Settings },
    ];
  } else if (isEmployee) {
    navLinks = [
      { to: '/admin/patio', label: 'Pátio', shortLabel: 'Pátio', icon: ArrowUpDown },
      { to: '/admin/financeiro', label: 'Caixa', shortLabel: 'Caixa', icon: DollarSign },
    ];
  } else if (isLoggedIn) {
    // Logado, o início é a própria loja; a estética automotiva vem em seguida
    navLinks = [
      { to: '/loja', label: 'Conveniência', shortLabel: 'Loja', icon: ShoppingBag },
      { to: '/loja/pedidos', label: 'Meus pedidos', shortLabel: 'Pedidos', icon: Receipt },
      { to: '/agenda', label: 'Agendar lavagem', shortLabel: 'Lavagem', icon: CalendarDays },
      { to: '/meus-agendamentos', label: 'Agendamentos', shortLabel: 'Agendados', icon: ClipboardList },
      { to: '/garagem', label: 'Garagem', shortLabel: 'Garagem', icon: Car },
    ];
  } else {
    navLinks = [
      { to: '/', label: 'Início', shortLabel: 'Início', icon: Home },
      { to: '/loja', label: 'Conveniência', shortLabel: 'Loja', icon: ShoppingBag },
      { to: '/servicos', label: 'Estética automotiva', shortLabel: 'Estética', icon: Sparkles },
      { to: '/agenda', label: 'Agendar lavagem', shortLabel: 'Agendar', icon: CalendarDays },
    ];
  }

  // Barra de baixo com muitos itens (dono na conveniência): rola para o lado em vez de espremer os nomes
  const bottomScroll = navLinks.length > 7;
  // Cliente logado: topo com "Meus dados" e "Sair"
  const clientTop = isLoggedIn && !isStaff;
  // Topo com mais botões (cliente com "Meus dados"; conta da plataforma com Clientes, Equipe e Plataforma): o nome ao lado do logo só a partir de 640 px
  const narrowLogo = clientTop || isSuperAdmin;

  // Áreas do cliente: sem login não mostram nenhum dado, só o convite para entrar
  const clientOnly = (page: JSX.Element) => {
    if (isStaff) return <Navigate to={staffHome} replace />;
    return isLoggedIn ? page : <SignInRequired onSignIn={openAuthModal} />;
  };
  // Só dono ou gerente (preços, faturamento, configurações e equipe)
  const adminOnly = (page: JSX.Element) => (isAdmin ? page : <Navigate to={isEmployee ? '/admin/patio' : '/'} replace />);
  // Dono, gerente ou funcionário (a operação do dia a dia)
  const staffOnly = (page: JSX.Element) => (isStaff ? page : <Navigate to="/" replace />);

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink">
      <a
        href="#conteudo"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-lg focus:bg-surface focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-ink focus:shadow-lg"
      >
        Pular para o conteúdo
      </a>

      <header className="sticky top-0 z-40 border-b border-line bg-surface/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link to={storeModule ? storeHome : isStaff ? '/admin/patio' : isLoggedIn ? '/loja' : '/'} className="flex flex-shrink-0 items-center gap-2.5">
            <img src="/logo-480.png" alt="" className="h-9 w-9 object-contain" />
            {/* Tela estreita: o nome some da vista, mas o link continua com nome para o leitor de tela.
                Cliente logado e conta da plataforma têm mais botões no topo: o nome só aparece a partir de 640 px. */}
            <span className={`sr-only ${narrowLogo ? 'sm:hidden' : 'min-[380px]:hidden'}`}>Studio 85</span>
            <div className={`hidden leading-tight ${narrowLogo ? 'sm:block' : 'min-[380px]:block'}`}>
              <span className="block text-base font-extrabold tracking-tight text-ink">Studio 85</span>
              {/* No computador o cliente logado tem o menu inteiro no topo: a linha de baixo sai para tudo caber */}
              <span className={`block text-[11px] font-medium text-ink-muted ${clientTop ? 'xl:hidden' : ''}`}>
                {storeModule ? 'Conveniência' : isAdmin ? 'Painel de gestão' : isEmployee ? 'Painel da equipe' : 'Conveniência e estética'}
              </span>
            </div>
          </Link>

          {/* O painel e a área logada têm mais itens: o menu de cima só a partir de 1280 px (antes disso, a barra de baixo).
              Se faltar espaço, o menu rola para o lado dentro do próprio espaço: nunca empurra o Sair para fora da tela. */}
          <nav
            aria-label="Principal"
            className={`no-scrollbar hidden min-w-0 flex-1 overflow-x-auto ${wideNav ? 'xl:flex' : 'lg:flex'}`}
          >
            <div className={`mx-auto flex w-max items-center ${wideNav ? 'gap-0.5' : 'gap-1'}`}>
              {navLinks.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end
                  className={({ isActive }) =>
                    `inline-flex items-center whitespace-nowrap rounded-lg py-2 text-sm font-semibold transition ${
                      wideNav ? 'gap-1.5 px-2' : 'gap-2 px-3'
                    } ${isActive ? 'bg-subtle text-ink' : 'text-ink-muted hover:bg-subtle hover:text-ink'}`
                  }
                >
                  <item.icon className="h-4 w-4" aria-hidden="true" />
                  {item.label}
                </NavLink>
              ))}
            </div>
          </nav>

          <div className="flex flex-shrink-0 items-center gap-1.5">
            {isAdmin && (
              <NavLink
                to="/admin/clientes"
                aria-label="Clientes"
                className={({ isActive }) =>
                  `inline-flex items-center rounded-lg p-2 transition ${
                    isActive ? 'bg-subtle text-ink' : 'text-ink-muted hover:bg-subtle hover:text-ink'
                  }`
                }
                title="Clientes"
              >
                <Contact className="h-5 w-5" aria-hidden="true" />
              </NavLink>
            )}
            {isAdmin && (
              <NavLink
                to="/admin/equipe"
                aria-label="Equipe"
                className={({ isActive }) =>
                  `inline-flex items-center rounded-lg p-2 transition ${
                    isActive ? 'bg-subtle text-ink' : 'text-ink-muted hover:bg-subtle hover:text-ink'
                  }`
                }
                title="Equipe"
              >
                <Users className="h-5 w-5" aria-hidden="true" />
              </NavLink>
            )}
            {/* Plataforma com nome à vista: no topo até 1280 px; acima disso o menu ocupa o topo e o botão vai para a faixa do módulo */}
            {isSuperAdmin && (
              <NavLink
                to="/plataforma"
                title="Plataforma"
                className={({ isActive }) =>
                  `inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg p-2 text-sm font-semibold transition sm:px-2.5 xl:hidden ${
                    isActive ? 'bg-subtle text-ink' : 'text-ink-muted hover:bg-subtle hover:text-ink'
                  }`
                }
              >
                <Gauge className="h-5 w-5" aria-hidden="true" />
                <span className="max-sm:sr-only">Plataforma</span>
              </NavLink>
            )}
            <button
              type="button"
              onClick={() => setDarkMode(!darkMode)}
              aria-label={darkMode ? 'Usar tema claro' : 'Usar tema escuro'}
              className="rounded-lg p-2 text-ink-muted transition hover:bg-subtle hover:text-ink"
            >
              {darkMode ? <Sun className="h-5 w-5" aria-hidden="true" /> : <Moon className="h-5 w-5" aria-hidden="true" />}
            </button>

            {isLoggedIn && user ? (
              <div className="flex items-center gap-1.5 border-l border-line pl-2">
                {/* Equipe: o nome fica na faixa do módulo. Cliente: a conta fica em "Meus dados". Assim o topo cabe em qualquer tela. */}
                {/* Cliente: "Meus dados" sempre à vista no topo, também no celular, para conferir e corrigir a conta */}
                {!isStaff && (
                  <NavLink
                    to="/meus-dados"
                    className={({ isActive }) =>
                      `inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1.5 text-[13px] font-semibold transition sm:px-3 sm:text-sm ${
                        isActive ? 'border-ink bg-subtle text-ink' : 'border-line-strong text-ink hover:bg-subtle'
                      }`
                    }
                  >
                    <UserRound className="h-4 w-4" aria-hidden="true" />
                    Meus dados
                  </NavLink>
                )}
                {/* Sair sempre à vista no topo, em qualquer tela (em tela muito estreita fica só o ícone) */}
                <button
                  type="button"
                  onClick={logout}
                  title="Sair da conta"
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg p-2 text-sm font-semibold text-ink-muted transition hover:bg-subtle hover:text-ink min-[380px]:px-2.5"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  <span className="max-[379px]:sr-only">Sair</span>
                </button>
              </div>
            ) : (
              <button type="button" onClick={() => openAuthModal('login')} className="btn-primary px-3.5 py-2">
                <LogIn className="h-4 w-4" aria-hidden="true" />
                Entrar
              </button>
            )}
          </div>
        </div>
        {/* Painel em dois módulos separados: faixa própria para caber em qualquer largura */}
        {isStaff && (
          <div className="border-t border-line">
            <div className="mx-auto flex h-12 max-w-6xl items-center gap-3 px-4 sm:px-6">
              <ModuleSwitch store={storeModule} newOrders={newStoreOrders} storeHome={storeHome} />
              <span className="hidden min-w-0 text-xs font-medium leading-4 text-ink-muted sm:line-clamp-2">
                {isEmployee
                  ? storeModule
                    ? 'Caixa, pedidos, vitrine e estoque da conveniência'
                    : 'Pátio e caixa da estética automotiva'
                  : storeModule
                    ? 'Caixa, pedidos, produtos, entregas e vendas da conveniência'
                    : 'Agenda, pátio e caixa da estética automotiva'}
              </span>
              <div className="ml-auto flex flex-shrink-0 items-center gap-3">
                {isSuperAdmin && (
                  <NavLink
                    to="/plataforma"
                    className={({ isActive }) =>
                      `hidden items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-sm font-semibold transition xl:inline-flex ${
                        isActive ? 'border-ink bg-subtle text-ink' : 'border-line-strong text-ink hover:bg-subtle'
                      }`
                    }
                  >
                    <Gauge className="h-4 w-4" aria-hidden="true" />
                    Plataforma
                  </NavLink>
                )}
                {user && (
                  <span className="hidden max-w-[180px] items-center gap-1.5 text-sm font-semibold text-ink md:inline-flex" title={user.name}>
                    <UserRound className="h-4 w-4 flex-shrink-0 text-ink-muted" aria-hidden="true" />
                    <span className="truncate">{user.name.split(' ')[0]}</span>
                  </span>
                )}
              </div>
            </div>
          </div>
        )}
      </header>

      <main id="conteudo" className="mx-auto w-full max-w-6xl flex-1 px-4 pb-12 pt-6 sm:px-6 sm:pt-8">
        <InstallBanner />
        <Routes>
          <Route path="/admin/patio" element={staffOnly(<AdminPatioPage />)} />
          <Route path="/admin/agenda" element={adminOnly(<AdminAgendaPage />)} />
          <Route path="/admin/servicos" element={adminOnly(<AdminServicesPage />)} />
          <Route path="/admin/financeiro" element={staffOnly(<AdminFinanceiroPage />)} />
          <Route path="/admin/pagamentos" element={adminOnly(<AdminPagamentosPage />)} />
          <Route path="/admin/receita" element={adminOnly(<AdminReceitaPage />)} />
          <Route path="/admin/configuracoes" element={adminOnly(<AdminSettingsPage />)} />
          <Route path="/admin/assinaturas" element={adminOnly(<AdminAssinaturasPage />)} />
          <Route path="/admin/avisos" element={adminOnly(<AdminAvisosPage />)} />
          <Route path="/admin/loja" element={isEmployee ? <Navigate to="/admin/loja/pedidos" replace /> : adminOnly(<AdminStoreDashboardPage />)} />
          <Route path="/admin/loja/caixa" element={staffOnly(<AdminStoreRegisterPage />)} />
          <Route path="/admin/loja/pedidos" element={staffOnly(<AdminStoreOrdersPage />)} />
          <Route path="/admin/loja/produtos" element={staffOnly(<AdminStoreProductsPage />)} />
          <Route path="/admin/loja/estoque" element={staffOnly(<AdminStoreStockPage />)} />
          <Route path="/admin/loja/entregas" element={adminOnly(<AdminStoreDeliveryPage />)} />
          <Route path="/admin/loja/cupons" element={adminOnly(<AdminStoreCouponsPage />)} />
          <Route path="/admin/loja/ajustes" element={adminOnly(<AdminStoreSettingsPage />)} />
          <Route path="/admin/equipe" element={adminOnly(<AdminTeamPage />)} />
          <Route path="/admin/clientes" element={adminOnly(<AdminCustomersPage />)} />
          <Route path="/plataforma" element={isSuperAdmin ? <SuperAdminPage /> : <Navigate to="/" replace />} />
          {/* Link privado que o dono manda ao cliente: não aparece em menu nenhum */}
          <Route path="/assinatura/:token" element={<SubscriptionSetupPage />} />

          {/* Depois do login: a equipe cai na conveniência do painel e o cliente cai direto na loja */}
          <Route path="/" element={isStaff ? <Navigate to={staffHome} replace /> : isLoggedIn ? <Navigate to="/loja" replace /> : <WelcomePage />} />
          <Route path="/servicos" element={isStaff ? <Navigate to={isAdmin ? '/admin/servicos' : '/admin/patio'} replace /> : <CatalogPage />} />
          {/* Quem é da equipe e abre a loja cai no painel da conveniência */}
          <Route path="/loja" element={isStaff ? <Navigate to={storeHome} replace /> : <StorePage />} />
          <Route path="/loja/sacola" element={isStaff ? <Navigate to={storeHome} replace /> : <StoreCartPage />} />
          <Route path="/loja/pedidos" element={clientOnly(<StoreOrdersPage />)} />
          <Route path="/loja/pedidos/:id" element={clientOnly(<StoreOrderPage />)} />
          <Route path="/agenda" element={isStaff ? <Navigate to="/admin/patio" replace /> : <AgendaPage />} />
          <Route path="/meus-agendamentos" element={clientOnly(<ClientAppointmentsPage />)} />
          <Route path="/garagem" element={clientOnly(<VehiclesPage />)} />
          <Route path="/enderecos" element={clientOnly(<AddressesPage />)} />
          <Route path="/meus-dados" element={clientOnly(<MyDataPage />)} />

          <Route path="/termos" element={<LegalPage slug="terms_of_use" />} />
          <Route path="/privacidade" element={<LegalPage slug="privacy_policy" />} />
          <Route path="/cancelamento" element={<LegalPage slug="cancellation_policy" />} />
          <Route path="/trocas-e-cancelamentos" element={<LegalPage slug="store_cancellation_policy" />} />

          <Route path="*" element={<Navigate to={isStaff ? staffHome : '/'} replace />} />
        </Routes>
      </main>

      <nav
        aria-label="Navegação inferior"
        // Muitos itens (dono na conveniência): o menu rola para o lado em vez de espremer os nomes
        className={`fixed bottom-0 left-0 right-0 z-40 flex items-stretch border-t border-line bg-surface/95 px-1 pb-[env(safe-area-inset-bottom)] backdrop-blur ${
          bottomScroll ? 'no-scrollbar overflow-x-auto' : 'justify-around'
        } ${wideNav ? 'xl:hidden' : 'lg:hidden'}`}
      >
        {/* Nome comprido encolhe com reticências: nada passa da borda da tela. O Sair fica no topo. */}
        {navLinks.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end
            className={({ isActive }) =>
              `flex flex-1 flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-semibold transition ${
                bottomScroll ? 'min-w-[4rem]' : 'min-w-0'
              } ${isActive ? 'text-accent-text' : 'text-ink-muted hover:text-ink'}`
            }
          >
            <item.icon className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
            <span className="max-w-full truncate px-0.5">{item.shortLabel}</span>
          </NavLink>
        ))}
        {!isLoggedIn && (
          <button
            type="button"
            onClick={() => openAuthModal('login')}
            className="flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-semibold text-ink-muted"
          >
            <LogIn className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
            <span className="max-w-full truncate px-0.5">Entrar</span>
          </button>
        )}
      </nav>

      <footer className={`border-t border-line bg-surface pb-24 pt-6 text-sm text-ink-muted ${wideNav ? 'xl:pb-6' : 'lg:pb-6'}`}>
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 sm:px-6 md:flex-row md:items-center md:justify-between">
          <div className="space-y-2">
            <p>Studio 85 · Conveniência e estética automotiva</p>
            <a href={SHOP_MAPS_URL} target="_blank" rel="noopener noreferrer" className="block hover:text-ink">
              {SHOP_ADDRESS}
            </a>
            <nav aria-label="Documentos" className="flex flex-wrap gap-x-4 gap-y-1">
              <Link to="/termos" className="underline hover:text-ink">Termos de Uso</Link>
              <Link to="/privacidade" className="underline hover:text-ink">Privacidade</Link>
              <Link to="/cancelamento" className="underline hover:text-ink">Cancelamento da estética</Link>
              <Link to="/trocas-e-cancelamentos" className="underline hover:text-ink">Trocas da conveniência</Link>
            </nav>
          </div>
          <div className="flex flex-col items-start gap-3 md:items-end">
            <a
              href={whatsappLink('Olá! Gostaria de falar com o Studio 85.')}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 font-semibold text-ink hover:text-accent-text"
            >
              <MessageCircle className="h-4 w-4" aria-hidden="true" />
              WhatsApp {WHATSAPP_DISPLAY}
            </a>
            <InstallAppLink />
          </div>
        </div>
      </footer>

      <RouteMeta />
      <AuthModal />
      <CompleteProfileModal />
    </div>
  );
}

/** Painel em dois módulos: conveniência (primeiro, com aviso de pedido novo) e estética automotiva */
function ModuleSwitch({ store, newOrders, storeHome }: { store: boolean; newOrders: number; storeHome: string }) {
  return (
    <nav aria-label="Módulo do painel" className="inline-grid flex-shrink-0 grid-cols-2 gap-1 rounded-xl bg-subtle p-1">
      <Link
        to={newOrders > 0 ? '/admin/loja/pedidos' : storeHome}
        aria-current={store ? 'page' : undefined}
        className={`relative inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-bold transition sm:px-3 sm:text-sm ${
          store ? 'bg-surface text-ink shadow-sm' : 'text-ink-muted hover:text-ink'
        }`}
      >
        <ShoppingBag className="h-4 w-4" aria-hidden="true" />
        Conveniência
        {newOrders > 0 && (
          <span className="absolute -right-1.5 -top-1.5 inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-red-600 px-1 text-[11px] font-extrabold text-white">
            {newOrders}
            <span className="sr-only"> {newOrders === 1 ? 'pedido novo' : 'pedidos novos'}</span>
          </span>
        )}
      </Link>
      <Link
        to="/admin/patio"
        aria-current={!store ? 'page' : undefined}
        className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-bold transition sm:px-3 sm:text-sm ${
          !store ? 'bg-surface text-ink shadow-sm' : 'text-ink-muted hover:text-ink'
        }`}
      >
        <Car className="h-4 w-4" aria-hidden="true" />
        <span className="min-[400px]:hidden">Estética</span>
        <span className="hidden min-[400px]:inline">Estética automotiva</span>
      </Link>
    </nav>
  );
}

function SignInRequired({ onSignIn }: { onSignIn: (mode?: 'login' | 'register', reason?: string) => void }) {
  return (
    <div className="card mx-auto max-w-md p-8 text-center">
      <h1 className="text-xl font-bold text-ink">Entre na sua conta</h1>
      <p className="mt-2 text-sm text-ink-muted">
        Esta área mostra seus agendamentos e veículos. Entre ou crie uma conta para continuar.
      </p>
      <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
        <button type="button" onClick={() => onSignIn('login')} className="btn-primary">
          Entrar
        </button>
        <button type="button" onClick={() => onSignIn('register')} className="btn-secondary">
          Criar conta
        </button>
      </div>
    </div>
  );
}
