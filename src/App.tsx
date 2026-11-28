import { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  Bot,
  LayoutGrid,
  Lock,
  LogOut,
  Menu,
  Shield,
  Sliders,
  Users,
  X,
} from 'lucide-react';
import type { AdminAlertEvent, AuthStatusResponse } from '../shared/types';
import {
  api,
  type AdminOverviewData,
  type BotBootstrapData,
  type SuperadminSettingsData,
  type SuperadminStockData,
} from './lib/api';
import { TelegramBotWorkspace } from './components/TelegramBotWorkspace';
import { LiveAlertsPanel } from './components/LiveAlertsPanel';
import { MenuStudioPanel } from './components/MenuStudioPanel';
import { UsersOrdersPanel } from './components/UsersOrdersPanel';
import { StockVaultPanel } from './components/StockVaultPanel';
import { CryptoBotSetupPanel } from './components/CryptoBotSetupPanel';
import { OperatorAuthGate } from './components/OperatorAuthGate';

type NavTab = 'bot' | 'alerts' | 'menu' | 'users' | 'vault' | 'setup';

interface OperatorSession {
  token: string;
  role: 'admin' | 'superadmin';
  label: string;
}

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  section: 'bot' | 'admin' | 'superadmin';
  icon: typeof Bot;
}> = [
  { id: 'bot', label: 'Live Telegram Bot', section: 'bot', icon: Bot },
  { id: 'alerts', label: 'Live Alerts', section: 'admin', icon: Bell },
  { id: 'menu', label: 'Menu Studio', section: 'admin', icon: LayoutGrid },
  { id: 'users', label: 'Users & Orders', section: 'admin', icon: Users },
  { id: 'vault', label: 'Stock Vault', section: 'superadmin', icon: Lock },
  { id: 'setup', label: 'Crypto & Bot Setup', section: 'superadmin', icon: Sliders },
];

export default function App() {
  const [isStandaloneStore] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    if (params.get('view') === 'store') return true;
    const tgInitData = (
      window as unknown as { Telegram?: { WebApp?: { initData?: string } } }
    ).Telegram?.WebApp?.initData;
    return Boolean(tgInitData && tgInitData.length > 0);
  });

  const [activeTab, setActiveTab] = useState<NavTab>('bot');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Operator session held strictly in React memory (never persisted to localStorage)
  const [session, setSession] = useState<OperatorSession | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);

  const [bootstrap, setBootstrap] = useState<BotBootstrapData | null>(null);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);

  const [adminOverview, setAdminOverview] = useState<AdminOverviewData | null>(null);
  const [alertsLoading, setAlertsLoading] = useState(false);
  const [unreadAlerts, setUnreadAlerts] = useState(0);

  const [stockVault, setStockVault] = useState<SuperadminStockData | null>(null);
  const [superSettings, setSuperSettings] = useState<SuperadminSettingsData | null>(null);

  const loadBootstrap = useCallback(async () => {
    try {
      const [boot, auth] = await Promise.all([
        api.getBotBootstrap(),
        api.getAuthStatus(session?.token),
      ]);
      setBootstrap(boot);
      setAuthStatus(auth);
      setBootstrapError(null);
    } catch (err) {
      setBootstrapError(err instanceof Error ? err.message : 'Unable to connect to VaultDrop API.');
    }
  }, [session?.token]);

  const loadAdminOverview = useCallback(async () => {
    if (!session) return;
    setAlertsLoading(true);
    try {
      const overview = await api.getAdminOverview(session.token);
      setAdminOverview(overview);
    } finally {
      setAlertsLoading(false);
    }
  }, [session]);

  const loadSuperadminData = useCallback(async () => {
    if (!session || session.role !== 'superadmin') return;
    const [vault, settings] = await Promise.all([
      api.getSuperadminStock(session.token),
      api.getSuperadminSettings(session.token),
    ]);
    setStockVault(vault);
    setSuperSettings(settings);
  }, [session]);

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  useEffect(() => {
    if (!session) {
      setAdminOverview(null);
      setStockVault(null);
      setSuperSettings(null);
      return;
    }
    void loadAdminOverview();
    if (session.role === 'superadmin') {
      void loadSuperadminData();
    } else {
      setStockVault(null);
      setSuperSettings(null);
    }
  }, [session, loadAdminOverview, loadSuperadminData]);

  // Real-time Server-Sent Events subscription using Authorization Bearer header
  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();

    async function connectStream() {
      try {
        const res = await fetch('/api/admin/alerts/stream', {
          headers: { Authorization: `Bearer ${session!.token}` },
          signal: controller.signal,
        });
        if (!res.ok || !res.body) return;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() || '';
          for (const frame of frames) {
            const line = frame.trim();
            if (!line.startsWith('data:')) continue;
            const jsonText = line.slice(5).trim();
            try {
              const parsed = JSON.parse(jsonText) as AdminAlertEvent & { type?: string };
              if (parsed.type === 'connected') continue;
              setAdminOverview((prev) =>
                prev ? { ...prev, alerts: [parsed, ...prev.alerts].slice(0, 250) } : prev
              );
              setUnreadAlerts((n) => n + 1);
            } catch {
              // ignore malformed frame
            }
          }
        }
      } catch {
        // stream closed or aborted on sign-out
      }
    }

    void connectStream();
    return () => {
      controller.abort();
    };
  }, [session]);

  // Refresh operator data whenever switching to an operator tab
  useEffect(() => {
    if (activeTab === 'alerts') {
      setUnreadAlerts(0);
    }
    if (session && (activeTab === 'alerts' || activeTab === 'users' || activeTab === 'menu')) {
      void loadAdminOverview();
    }
    if (session?.role === 'superadmin' && (activeTab === 'vault' || activeTab === 'setup')) {
      void loadSuperadminData();
    }
  }, [activeTab, session, loadAdminOverview, loadSuperadminData]);

  function handleSelectTab(tab: NavTab) {
    setActiveTab(tab);
    setMobileNavOpen(false);
    if (tab === 'alerts') {
      setUnreadAlerts(0);
    }
  }

  function handleAuthenticated(token: string, role: 'admin' | 'superadmin', label: string) {
    setSession({ token, role, label });
  }

  function handleSignOut() {
    setSession(null);
    setUnreadAlerts(0);
  }

  const activeNavMeta = NAV_ITEMS.find((item) => item.id === activeTab)!;

  // Dedicated standalone Telegram Mini App Storefront (zero operator UI exposed)
  if (isStandaloneStore) {
    return (
      <div className="min-h-screen bg-[#0B121B] text-slate-100">
        {bootstrapError ? (
          <div className="mx-auto max-w-xl p-4">
            <div
              role="alert"
              className="rounded-xl border border-red-500/35 bg-red-950/50 p-4 text-xs text-red-200"
            >
              {bootstrapError}
            </div>
          </div>
        ) : !bootstrap ? (
          <div className="mx-auto max-w-xl p-4">
            <div className="h-[640px] rounded-2xl border border-white/10 bg-[#17212B] animate-pulse" />
          </div>
        ) : (
          <TelegramBotWorkspace
            menu={bootstrap.menu}
            networks={bootstrap.networks}
            demoCustomers={bootstrap.demoCustomers}
            telegramConfigured={bootstrap.telegramConfigured}
            telegramStatus={bootstrap.telegramStatus}
            standaloneStoreMode={true}
            onRefreshBootstrap={loadBootstrap}
            onJumpToConsole={() => {}}
          />
        )}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Desktop Left Sidebar (248px) */}
      <aside className="hidden lg:flex lg:w-[248px] lg:shrink-0 lg:flex-col border-r border-slate-200 bg-white">
        <div className="flex h-14 items-center gap-2.5 border-b border-slate-200 px-5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-900 text-white">
            <Shield className="h-4 w-4" />
          </div>
          <span className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
            VaultDrop
          </span>
        </div>

        <nav aria-label="Primary Workspace Navigation" className="flex-1 space-y-6 px-3 py-5">
          <div>
            <p className="px-2.5 text-[11px] font-medium text-slate-400">Customer Bot</p>
            <div className="mt-1.5 space-y-0.5">
              {NAV_ITEMS.filter((i) => i.section === 'bot').map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectTab(item.id)}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <p className="px-2.5 text-[11px] font-medium text-slate-400">Admin Console</p>
            <div className="mt-1.5 space-y-0.5">
              {NAV_ITEMS.filter((i) => i.section === 'admin').map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectTab(item.id)}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="h-4 w-4 shrink-0" />
                      {item.label}
                    </span>
                    {item.id === 'alerts' && unreadAlerts > 0 ? (
                      <span className="font-mono text-[11px] tabular-nums text-sky-500 font-semibold">
                        +{unreadAlerts}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <p className="px-2.5 text-[11px] font-medium text-slate-400">Superadmin Only</p>
            <div className="mt-1.5 space-y-0.5">
              {NAV_ITEMS.filter((i) => i.section === 'superadmin').map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectTab(item.id)}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>
        </nav>

        <div className="border-t border-slate-200 p-4">
          {session ? (
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900 truncate">{session.label}</p>
                <p className="text-[11px] text-slate-500">
                  {session.role === 'superadmin' ? 'Full Vault Access' : 'Menu & Alerts Only'}
                </p>
              </div>
              <button
                type="button"
                onClick={handleSignOut}
                aria-label="Lock operator session"
                className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => handleSelectTab('alerts')}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              Operator Sign In
            </button>
          )}
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen ? (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileNavOpen(false)}
          />
          <div className="relative z-50 flex w-64 flex-col bg-white border-r border-slate-200">
            <div className="flex h-14 items-center justify-between border-b border-slate-200 px-4">
              <span className="font-display text-base font-bold text-slate-900">VaultDrop</span>
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileNavOpen(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 space-y-1 p-3">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectTab(item.id)}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-xs font-medium ${
                      active
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    {item.label}
                  </button>
                );
              })}
            </nav>
          </div>
        </div>
      ) : null}

      {/* Main Content Area */}
      <div className="flex flex-1 flex-col min-w-0">
        {/* Top Bar Contract: Breadcrumb on Left + 1 Primary Control on Right */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileNavOpen(true)}
              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 min-w-0">
              <span className="hidden sm:inline font-medium text-slate-900 whitespace-nowrap">
                VaultDrop
              </span>
              <span aria-hidden="true" className="hidden sm:inline">
                /
              </span>
              <span className="truncate font-semibold sm:font-medium text-slate-900 sm:text-slate-700">
                {activeNavMeta.label}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {session ? (
              <button
                type="button"
                onClick={handleSignOut}
                className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                Lock {session.label}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleSelectTab('alerts')}
                className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                Operator Console
              </button>
            )}
          </div>
        </header>

        {/* Main Workspace Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1280px] w-full mx-auto">
          {bootstrapError ? (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-700"
            >
              {bootstrapError}
            </div>
          ) : !bootstrap ? (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="lg:col-span-7 h-[520px] rounded-2xl border border-slate-200 bg-white animate-pulse" />
              <div className="lg:col-span-5 h-[320px] rounded-xl border border-slate-200 bg-white animate-pulse" />
            </div>
          ) : (
            <>
              {activeTab === 'bot' ? (
                <TelegramBotWorkspace
                  menu={bootstrap.menu}
                  networks={bootstrap.networks}
                  demoCustomers={bootstrap.demoCustomers}
                  telegramConfigured={bootstrap.telegramConfigured}
                  telegramStatus={bootstrap.telegramStatus}
                  onRefreshBootstrap={loadBootstrap}
                  onJumpToConsole={(target) => handleSelectTab(target)}
                />
              ) : null}

              {activeTab === 'alerts' ? (
                session ? (
                  <LiveAlertsPanel
                    alerts={adminOverview?.alerts || []}
                    loading={alertsLoading}
                    onRefresh={loadAdminOverview}
                  />
                ) : (
                  <OperatorAuthGate
                    requiredRole="admin"
                    authStatus={authStatus}
                    currentRole={null}
                    onAuthenticated={handleAuthenticated}
                    onStatusRefresh={loadBootstrap}
                  />
                )
              ) : null}

              {activeTab === 'menu' ? (
                session ? (
                  <MenuStudioPanel
                    token={session.token}
                    menu={adminOverview?.menu || bootstrap.menu}
                    onMenuUpdated={(updatedMenu) => {
                      setAdminOverview((prev) => (prev ? { ...prev, menu: updatedMenu } : prev));
                      void loadBootstrap();
                    }}
                  />
                ) : (
                  <OperatorAuthGate
                    requiredRole="admin"
                    authStatus={authStatus}
                    currentRole={null}
                    onAuthenticated={handleAuthenticated}
                    onStatusRefresh={loadBootstrap}
                  />
                )
              ) : null}

              {activeTab === 'users' ? (
                session ? (
                  <UsersOrdersPanel
                    customers={adminOverview?.customers || []}
                    orders={adminOverview?.orders || []}
                    stats={
                      adminOverview?.stats || {
                        totalUsers: 0,
                        totalOrders: 0,
                        totalRevenueUsd: 0,
                        securityBlocks: 0,
                      }
                    }
                  />
                ) : (
                  <OperatorAuthGate
                    requiredRole="admin"
                    authStatus={authStatus}
                    currentRole={null}
                    onAuthenticated={handleAuthenticated}
                    onStatusRefresh={loadBootstrap}
                  />
                )
              ) : null}

              {activeTab === 'vault' ? (
                session?.role === 'superadmin' && stockVault ? (
                  <StockVaultPanel
                    token={session.token}
                    vault={stockVault}
                    onVaultUpdated={(nextVault) => {
                      setStockVault(nextVault);
                      void loadBootstrap();
                    }}
                  />
                ) : (
                  <OperatorAuthGate
                    requiredRole="superadmin"
                    authStatus={authStatus}
                    currentRole={session?.role || null}
                    onAuthenticated={handleAuthenticated}
                    onStatusRefresh={loadBootstrap}
                  />
                )
              ) : null}

              {activeTab === 'setup' ? (
                session?.role === 'superadmin' && superSettings ? (
                  <CryptoBotSetupPanel
                    token={session.token}
                    settings={superSettings}
                    onSettingsUpdated={(nextSettings) => {
                      setSuperSettings(nextSettings);
                      void loadBootstrap();
                    }}
                  />
                ) : (
                  <OperatorAuthGate
                    requiredRole="superadmin"
                    authStatus={authStatus}
                    currentRole={session?.role || null}
                    onAuthenticated={handleAuthenticated}
                    onStatusRefresh={loadBootstrap}
                  />
                )
              ) : null}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
