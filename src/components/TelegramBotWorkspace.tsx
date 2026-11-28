import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Bot,
  Check,
  ChevronRight,
  Copy,
  CreditCard,
  Eye,
  EyeOff,
  History,
  MessageSquare,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  UserPlus,
  Wallet,
} from 'lucide-react';
import type {
  CryptoInvoice,
  CryptoNetworkConfig,
  CryptoNetworkId,
  PublicMenuConfig,
  PublicVoucherItem,
  PurchaseOrder,
} from '../../shared/types';
import {
  api,
  ApiError,
  type BotBootstrapData,
  type CustomerProfileData,
  type TelegramStatusInfo,
} from '../lib/api';
import { ResilientImage } from './ResilientImage';

interface TelegramWebAppUser {
  id: number;
  username?: string;
  first_name?: string;
  last_name?: string;
}

interface TelegramWindow {
  Telegram?: {
    WebApp?: {
      initData?: string;
      initDataUnsafe?: {
        user?: TelegramWebAppUser;
      };
      ready?: () => void;
      expand?: () => void;
    };
  };
}

interface TelegramBotWorkspaceProps {
  menu: PublicMenuConfig;
  networks: CryptoNetworkConfig[];
  demoCustomers: BotBootstrapData['demoCustomers'];
  telegramConfigured: boolean;
  telegramStatus?: TelegramStatusInfo;
  standaloneStoreMode?: boolean;
  onRefreshBootstrap: () => Promise<void>;
  onJumpToConsole: (tab: 'alerts' | 'menu' | 'vault') => void;
}

type BotScreen =
  | { view: 'home' }
  | { view: 'category'; categoryId: string }
  | { view: 'voucher'; voucherId: string }
  | { view: 'invoice'; invoice: CryptoInvoice }
  | { view: 'delivered'; order: PurchaseOrder }
  | { view: 'profile' }
  | { view: 'support' };

interface ChatEntry {
  id: string;
  role: 'user' | 'assistant' | 'security';
  text: string;
  timestamp: string;
}

function DeterministicQrSvg({ seed }: { seed: string }) {
  const cells = useMemo(() => {
    const grid: boolean[] = [];
    let hash = 2166136261;
    for (let i = 0; i < seed.length; i++) {
      hash ^= seed.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    for (let r = 0; r < 11; r++) {
      for (let c = 0; c < 11; c++) {
        const isCorner =
          (r < 3 && c < 3) || (r < 3 && c > 7) || (r > 7 && c < 3);
        if (isCorner) {
          grid.push(true);
        } else {
          const bit = ((hash >>> ((r * 11 + c) % 24)) ^ (r * 7 + c * 13)) & 1;
          grid.push(bit === 1);
        }
      }
    }
    return grid;
  }, [seed]);

  return (
    <svg
      viewBox="0 0 110 110"
      aria-label="Deposit address verification matrix"
      className="h-24 w-24 shrink-0 rounded-lg bg-white p-1.5"
    >
      {cells.map((filled, idx) => {
        if (!filled) return null;
        const row = Math.floor(idx / 11);
        const col = idx % 11;
        return (
          <rect
            key={idx}
            x={col * 10}
            y={row * 10}
            width="8.5"
            height="8.5"
            rx="1.5"
            fill="#0F172A"
          />
        );
      })}
    </svg>
  );
}

function availabilityLabel(status: PublicVoucherItem['availability']): {
  text: string;
  className: string;
} {
  if (status === 'out_of_stock') {
    return { text: 'Sold Out', className: 'text-red-400' };
  }
  if (status === 'low_stock') {
    return { text: 'Limited Stock', className: 'text-amber-300' };
  }
  return { text: 'Instant Delivery', className: 'text-emerald-400' };
}

export function TelegramBotWorkspace({
  menu,
  networks,
  demoCustomers,
  telegramConfigured,
  telegramStatus,
  standaloneStoreMode = false,
  onRefreshBootstrap,
  onJumpToConsole,
}: TelegramBotWorkspaceProps) {
  const [activeUserId, setActiveUserId] = useState<string>(
    demoCustomers[0]?.tgId || 'tg_704192'
  );
  const [profile, setProfile] = useState<CustomerProfileData | null>(null);
  const [screen, setScreen] = useState<BotScreen>({ view: 'home' });
  const [botFeedback, setBotFeedback] = useState<{
    tone: 'error' | 'success' | 'warning';
    text: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  // Checkout / payment states
  const [manualTxHash, setManualTxHash] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [revealedOrders, setRevealedOrders] = useState<Record<string, boolean>>({});

  // AI support chat state
  const [chatInput, setChatInput] = useState('');
  const [chatSending, setChatSending] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatEntry[]>([
    {
      id: 'welcome_support',
      role: 'assistant',
      text: menu.supportGreeting,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    },
  ]);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // New Telegram user registration state
  const [showNewUserForm, setShowNewUserForm] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');

  useEffect(() => {
    const tgApp = (window as unknown as TelegramWindow).Telegram?.WebApp;
    if (!tgApp) return;
    try {
      tgApp.ready?.();
      tgApp.expand?.();
    } catch {
      // ignore if outside Telegram host
    }
    const tgUser = tgApp.initDataUnsafe?.user;
    if (!tgUser?.id) return;

    let cancelled = false;
    const tgId = `tg_${tgUser.id}`;
    const username = tgUser.username || `user_${tgUser.id}`;
    const displayName =
      [tgUser.first_name, tgUser.last_name].filter(Boolean).join(' ').trim() || username;

    api
      .startBotSession({ tgId, username, displayName })
      .then((res) => {
        if (cancelled) return;
        setActiveUserId(res.profile.customer.tgId);
        setProfile(res.profile);
      })
      .catch(() => {
        // fall back to default profile if offline
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let active = true;
    async function loadProfile() {
      try {
        const data = await api.getCustomerProfile(activeUserId);
        if (active) setProfile(data);
      } catch {
        // ignore if switching
      }
    }
    loadProfile();
    return () => {
      active = false;
    };
  }, [activeUserId]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages, screen]);

  const activeCategory = useMemo(() => {
    if (screen.view !== 'category') return null;
    return menu.categories.find((c) => c.id === screen.categoryId) || null;
  }, [menu.categories, screen]);

  const activeVoucher = useMemo(() => {
    if (screen.view !== 'voucher') return null;
    return menu.vouchers.find((v) => v.id === screen.voucherId) || null;
  }, [menu.vouchers, screen]);

  const featuredVouchers = useMemo(
    () => menu.vouchers.filter((v) => v.featured).slice(0, 4),
    [menu.vouchers]
  );

  function copyValue(key: string, value: string) {
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
  }

  async function logTap(action: string, summary: string, detail?: string) {
    try {
      await api.recordInteraction({ userId: activeUserId, action, summary, detail });
    } catch {
      // Rate-limit errors surface on primary actions
    }
  }

  async function handleSelectCategory(categoryId: string, label: string) {
    setBotFeedback(null);
    setScreen({ view: 'category', categoryId });
    await logTap(
      'MENU_CATEGORY',
      `@${profile?.customer.username || activeUserId} opened category ${label}`
    );
  }

  async function handleSelectVoucher(voucher: PublicVoucherItem) {
    setBotFeedback(null);
    setScreen({ view: 'voucher', voucherId: voucher.id });
    await logTap(
      'VOUCHER_VIEW',
      `@${profile?.customer.username || activeUserId} inspected ${voucher.title} ($${voucher.priceUsd})`
    );
  }

  async function handleStartInvoice(voucher: PublicVoucherItem, network: CryptoNetworkConfig) {
    setBotFeedback(null);
    setBusy(true);
    try {
      const res = await api.createInvoice({
        userId: activeUserId,
        voucherId: voucher.id,
        network: network.id,
      });
      setManualTxHash('');
      setScreen({ view: 'invoice', invoice: res.invoice });
      const updatedProfile = await api.getCustomerProfile(activeUserId);
      setProfile(updatedProfile);
    } catch (err) {
      setBotFeedback({
        tone: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to create crypto invoice.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyConfirmedDemo(invoice: CryptoInvoice) {
    setBotFeedback(null);
    setBusy(true);
    try {
      const { settlement } = await api.buildDemoSettlement(invoice.id);
      const result = await api.verifyPayment(activeUserId, settlement);
      if (result.ok && result.order) {
        setScreen({ view: 'delivered', order: result.order });
        const [updatedProfile] = await Promise.all([
          api.getCustomerProfile(activeUserId),
          onRefreshBootstrap(),
        ]);
        setProfile(updatedProfile);
      }
    } catch (err) {
      setBotFeedback({
        tone: 'error',
        text: err instanceof ApiError ? err.message : 'Payment confirmation failed.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyAntiFraudTest(
    invoice: CryptoInvoice,
    mode: 'fake_hash' | 'underpaid' | 'replay' | 'manual'
  ) {
    setBotFeedback(null);
    setBusy(true);
    try {
      if (mode === 'manual') {
        const res = await api.verifyOnChainTx(activeUserId, invoice.id, manualTxHash.trim());
        if (res.ok && res.order) {
          setScreen({ view: 'delivered', order: res.order });
          const [updatedProfile] = await Promise.all([
            api.getCustomerProfile(activeUserId),
            onRefreshBootstrap(),
          ]);
          setProfile(updatedProfile);
        }
        return;
      }

      const knownReplayedTx =
        'a91f4d2c7e8b301955c6e4a8d2f109b7c4e2a1f8b6d3c5e7a9b1c2d3e4f5a6b7';
      const validLookingHash =
        invoice.network === 'ETH'
          ? `0x${'f'.repeat(64)}`
          : 'e'.repeat(64);

      const payload =
        mode === 'fake_hash'
          ? {
              invoiceId: invoice.id,
              txHash: 'FAKE-TX-99182-SPOOFED',
              sentAmountCrypto: invoice.expectedAmountCrypto,
              recipientAddress: invoice.depositAddress,
              confirmations: invoice.minConfirmations + 2,
              settlementSignature: 'forged_sig',
            }
          : mode === 'underpaid'
            ? {
                invoiceId: invoice.id,
                txHash: validLookingHash,
                sentAmountCrypto: Number((invoice.expectedAmountCrypto * 0.5).toFixed(6)),
                recipientAddress: invoice.depositAddress,
                confirmations: invoice.minConfirmations + 2,
                settlementSignature: 'forged_sig',
              }
            : {
                invoiceId: invoice.id,
                txHash: knownReplayedTx,
                sentAmountCrypto: invoice.expectedAmountCrypto,
                recipientAddress: invoice.depositAddress,
                confirmations: invoice.minConfirmations + 5,
                settlementSignature: 'forged_sig',
              };

      const res = await api.verifyPayment(activeUserId, payload);
      if (res.ok && res.order) {
        setScreen({ view: 'delivered', order: res.order });
      }
    } catch (err) {
      setBotFeedback({
        tone: 'error',
        text:
          err instanceof ApiError
            ? `Verification Rejected: ${err.message}`
            : 'Payment verification failed.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelInvoice(invoice: CryptoInvoice) {
    setBusy(true);
    try {
      await api.cancelInvoice(invoice.id, activeUserId);
      setScreen({ view: 'home' });
      const updated = await api.getCustomerProfile(activeUserId);
      setProfile(updated);
      setBotFeedback({ tone: 'warning', text: `Invoice ${invoice.id} cancelled.` });
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenProfile() {
    setBotFeedback(null);
    setScreen({ view: 'profile' });
    const updated = await api.getCustomerProfile(activeUserId);
    setProfile(updated);
    await logTap(
      'PROFILE_OPENED',
      `@${updated.customer.username} opened Profile & Purchase History (${updated.orders.length} orders)`
    );
  }

  async function handleOpenSupport() {
    setBotFeedback(null);
    setScreen({ view: 'support' });
    await logTap(
      'SUPPORT_OPENED',
      `@${profile?.customer.username || activeUserId} opened AI Chat Support`
    );
  }

  async function sendSupportPrompt(text: string) {
    const clean = text.trim();
    if (!clean || chatSending) return;
    const nowLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const userEntry: ChatEntry = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: clean,
      timestamp: nowLabel,
    };
    const nextHistory = [...chatMessages, userEntry];
    setChatMessages(nextHistory);
    setChatInput('');
    setChatSending(true);

    try {
      const res = await api.sendSupportMessage({
        userId: activeUserId,
        message: clean,
        history: chatMessages
          .filter((m) => m.role === 'user' || m.role === 'assistant')
          .map((m) => ({
            role: m.role === 'user' ? 'user' : 'assistant',
            text: m.text,
          })),
      });

      setChatMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: res.blockedBySecurity ? 'security' : 'assistant',
          text: res.reply || 'Support response received.',
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
      // Refresh profile in case risk score incremented
      const updated = await api.getCustomerProfile(activeUserId);
      setProfile(updated);
    } catch (err) {
      setChatMessages((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: 'security',
          text:
            err instanceof ApiError
              ? err.message
              : 'AI support could not reach the server. Please try again.',
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    } finally {
      setChatSending(false);
    }
  }

  async function handleSupportFormSubmit(e: FormEvent) {
    e.preventDefault();
    await sendSupportPrompt(chatInput);
  }

  async function handleRegisterUser(e: FormEvent) {
    e.preventDefault();
    const cleanUser = newUsername.replace(/^@+/, '').trim();
    if (!cleanUser) return;
    const tgId = `tg_${Math.floor(100000 + Math.random() * 899999)}`;
    const res = await api.startBotSession({
      tgId,
      username: cleanUser,
      displayName: newDisplayName.trim() || cleanUser,
    });
    setActiveUserId(res.profile.customer.tgId);
    setProfile(res.profile);
    setNewUsername('');
    setNewDisplayName('');
    setShowNewUserForm(false);
    setScreen({ view: 'home' });
    await onRefreshBootstrap();
  }

  const telegramStatusLabel =
    telegramStatus?.mode === 'polling'
      ? `Live Polling${telegramStatus.botUsername ? ` (@${telegramStatus.botUsername})` : ''}`
      : telegramStatus?.mode === 'webhook'
        ? `Webhook Active${telegramStatus.botUsername ? ` (@${telegramStatus.botUsername})` : ''}`
        : telegramConfigured
          ? 'Telegram API Connected'
          : 'Interactive Bot Engine Active';

  return (
    <div
      className={
        standaloneStoreMode
          ? 'mx-auto w-full max-w-xl'
          : 'grid grid-cols-1 gap-6 lg:grid-cols-12 items-start'
      }
    >
      {/* Left/Center: Interactive Telegram Bot Frame */}
      <div className={standaloneStoreMode ? 'w-full' : 'lg:col-span-7'}>
        <div
          className={`overflow-hidden bg-[#0E1621] text-slate-100 ${
            standaloneStoreMode
              ? 'flex min-h-dvh flex-col sm:min-h-[680px] sm:rounded-2xl sm:border sm:border-slate-800 sm:shadow-sm'
              : 'rounded-2xl border border-slate-800 shadow-sm'
          }`}
        >
          {/* Telegram Chat Top Bar */}
          <div className="flex items-center justify-between border-b border-white/10 bg-[#17212B] px-4 py-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-sky-500/15 text-sky-400 border border-sky-400/20">
                <Bot className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="font-display text-sm font-semibold text-white truncate">
                    {menu.botName}
                  </h2>
                  <span className="hidden sm:inline text-[11px] font-mono text-sky-400 whitespace-nowrap">
                    {menu.botHandle}
                  </span>
                </div>
                <p className="text-xs text-slate-400 truncate">
                  @{profile?.customer.username || 'loading'} · Instant Crypto Voucher Bot
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setBotFeedback(null);
                setScreen({ view: 'home' });
                void logTap(
                  'BOT_RESTART',
                  `@${profile?.customer.username || activeUserId} tapped /start menu`
                );
              }}
              aria-label="Return to bot home menu"
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-white/10 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              /start
            </button>
          </div>

          {/* Telegram Chat Body */}
          <div
            className={`tg-scroll overflow-y-auto p-4 sm:p-5 space-y-4 ${
              standaloneStoreMode ? 'flex-1' : 'max-h-[680px]'
            }`}
          >
            {/* Inline Feedback Alert inside Chat */}
            {botFeedback ? (
              <div
                role="alert"
                className={`rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed ${
                  botFeedback.tone === 'error'
                    ? 'border-red-500/35 bg-red-950/50 text-red-200'
                    : botFeedback.tone === 'warning'
                      ? 'border-amber-500/35 bg-amber-950/40 text-amber-200'
                      : 'border-emerald-500/35 bg-emerald-950/40 text-emerald-200'
                }`}
              >
                {botFeedback.text}
              </div>
            ) : null}

            {/* VIEW: HOME VISUAL BUTTON MENU */}
            {screen.view === 'home' ? (
              <div className="space-y-3">
                <div className="overflow-hidden rounded-xl border border-white/10 bg-[#17212B]">
                  <div className="relative h-44 w-full overflow-hidden">
                    <ResilientImage
                      src={menu.heroBannerUrl}
                      alt={menu.welcomeTitle}
                      fallbackTitle={menu.botName}
                      className="h-full w-full object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#17212B] via-[#17212B]/45 to-transparent" />
                    <div className="absolute bottom-3 left-4 right-4">
                      <h3 className="font-display text-lg font-semibold text-white leading-tight">
                        {menu.welcomeTitle}
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed text-slate-200/90">
                        {menu.welcomeSubtitle}
                      </p>
                    </div>
                  </div>

                  {/* Quick Account Strip inside Bot Message */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/8 px-4 py-2.5 text-xs text-slate-400">
                    <span>
                      Welcome back,{' '}
                      <strong className="font-medium text-slate-200">
                        {profile?.customer.displayName || 'Customer'}
                      </strong>
                    </span>
                    <span className="font-mono tabular-nums text-slate-300">
                      {profile?.customer.orderCount ?? 0}{' '}
                      {(profile?.customer.orderCount ?? 0) === 1 ? 'order' : 'orders'} · $
                      {(profile?.customer.totalSpentUsd ?? 0).toFixed(2)} spent
                    </span>
                  </div>
                </div>

                {/* Featured Visual Voucher Buttons */}
                {menu.showFeaturedStrip && featuredVouchers.length > 0 ? (
                  <div className="space-y-2">
                    <p className="px-1 text-xs font-medium text-slate-400">
                      Featured Vouchers
                    </p>
                    <div
                      className={`grid gap-2 ${
                        menu.gridColumns === 1 ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'
                      }`}
                    >
                      {featuredVouchers.map((voucher) => {
                        const avail = availabilityLabel(voucher.availability);
                        return (
                          <button
                            key={voucher.id}
                            type="button"
                            onClick={() => handleSelectVoucher(voucher)}
                            className="group flex items-center gap-3 rounded-xl border border-white/10 bg-[#1D2A38] p-2.5 text-left transition-all duration-150 hover:border-sky-400/40 hover:bg-[#233344] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                          >
                            <ResilientImage
                              src={voucher.artworkUrl}
                              alt={voucher.title}
                              className="h-12 w-16 shrink-0 rounded-lg object-cover"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-baseline justify-between gap-2">
                                <span className="truncate text-xs font-semibold text-white">
                                  {voucher.title}
                                </span>
                                <span className="font-mono text-xs font-semibold tabular-nums text-sky-300 shrink-0">
                                  ${voucher.priceUsd}
                                </span>
                              </div>
                              <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-400">
                                <span className="truncate">{voucher.regionLabel}</span>
                                <span aria-hidden="true">·</span>
                                <span className={avail.className}>{avail.text}</span>
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                {/* Telegram Inline Keyboard: Categories */}
                <div className="space-y-2">
                  <p className="px-1 text-xs font-medium text-slate-400">
                    Browse Catalog Categories
                  </p>
                  <div
                    className={`grid gap-2 ${
                      menu.gridColumns === 1 ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'
                    }`}
                  >
                    {menu.categories.map((cat) => {
                      const itemCount = menu.vouchers.filter(
                        (v) => v.categoryId === cat.id
                      ).length;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => handleSelectCategory(cat.id, cat.label)}
                          className="flex items-center justify-between rounded-xl border border-white/10 bg-[#22303F] px-3.5 py-3 text-left transition-colors duration-150 hover:bg-[#2A3B4D] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                        >
                          <div className="min-w-0">
                            <span className="block text-sm font-medium text-white truncate">
                              {cat.label}
                            </span>
                            <span className="block text-[11px] text-slate-400 truncate">
                              {itemCount} digital voucher{itemCount === 1 ? '' : 's'}
                            </span>
                          </div>
                          <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Telegram Inline Keyboard: Profile & AI Support */}
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleOpenProfile}
                    className="flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#1B2734] px-3.5 py-3 text-xs font-medium text-slate-100 transition-colors hover:bg-[#243445] whitespace-nowrap"
                  >
                    <History className="h-4 w-4 text-sky-400 shrink-0" />
                    My Profile & History
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenSupport}
                    className="flex items-center justify-center gap-2 rounded-xl border border-sky-400/25 bg-sky-500/15 px-3.5 py-3 text-xs font-medium text-sky-200 transition-colors hover:bg-sky-500/25 whitespace-nowrap"
                  >
                    <MessageSquare className="h-4 w-4 text-sky-300 shrink-0" />
                    AI Chat Support
                  </button>
                </div>
              </div>
            ) : null}

            {/* VIEW: CATEGORY VOUCHER LIST */}
            {screen.view === 'category' && activeCategory ? (
              <div className="space-y-3">
                <div className="rounded-xl border border-white/10 bg-[#17212B] p-4">
                  <h3 className="font-display text-base font-semibold text-white">
                    {activeCategory.label}
                  </h3>
                  <p className="mt-1 text-xs text-slate-400">{activeCategory.description}</p>
                </div>

                <div className="space-y-2">
                  {menu.vouchers
                    .filter((v) => v.categoryId === activeCategory.id)
                    .map((voucher) => {
                      const avail = availabilityLabel(voucher.availability);
                      return (
                        <button
                          key={voucher.id}
                          type="button"
                          onClick={() => handleSelectVoucher(voucher)}
                          className="flex w-full items-center gap-3.5 rounded-xl border border-white/10 bg-[#1E2C3A] p-3 text-left transition-colors hover:border-sky-400/40 hover:bg-[#253647]"
                        >
                          <ResilientImage
                            src={voucher.artworkUrl}
                            alt={voucher.title}
                            className="h-14 w-20 shrink-0 rounded-lg object-cover"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="font-display text-sm font-semibold text-white truncate">
                                {voucher.title}
                              </span>
                              <span className="font-mono text-sm font-semibold tabular-nums text-sky-300">
                                ${voucher.priceUsd}
                              </span>
                            </div>
                            <p className="mt-0.5 text-xs text-slate-400 truncate">
                              {voucher.subtitle}
                            </p>
                            <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-400">
                              <span>{voucher.regionLabel}</span>
                              <span aria-hidden="true">·</span>
                              <span className={avail.className}>{avail.text}</span>
                            </div>
                          </div>
                          <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                        </button>
                      );
                    })}
                </div>

                <button
                  type="button"
                  onClick={() => setScreen({ view: 'home' })}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#17212B] px-4 py-2.5 text-xs font-medium text-slate-200 hover:bg-[#202E3C]"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to Main Menu
                </button>
              </div>
            ) : null}

            {/* VIEW: VOUCHER DETAIL & CRYPTO CHECKOUT NETWORK SELECTOR */}
            {screen.view === 'voucher' && activeVoucher ? (
              <div className="space-y-3">
                <div className="overflow-hidden rounded-xl border border-white/10 bg-[#17212B]">
                  <div className="relative h-40 w-full">
                    <ResilientImage
                      src={activeVoucher.artworkUrl}
                      alt={activeVoucher.title}
                      className="h-full w-full object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#17212B] via-[#17212B]/35 to-transparent" />
                    <div className="absolute bottom-3 left-4 right-4 flex items-end justify-between gap-3">
                      <div>
                        <h3 className="font-display text-base font-semibold text-white">
                          {activeVoucher.title}
                        </h3>
                        <p className="text-xs text-slate-300">{activeVoucher.subtitle}</p>
                      </div>
                      <span className="font-mono text-lg font-semibold tabular-nums text-sky-300">
                        ${activeVoucher.priceUsd}
                      </span>
                    </div>
                  </div>
                  <div className="p-4 space-y-2.5">
                    <p className="text-xs leading-relaxed text-slate-300">
                      {activeVoucher.description}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                      <span>Value: {activeVoucher.denominationLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span>Region: {activeVoucher.regionLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span className={availabilityLabel(activeVoucher.availability).className}>
                        {availabilityLabel(activeVoucher.availability).text}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Network Selection Inline Keyboard */}
                <div className="space-y-2">
                  <p className="px-1 text-xs font-medium text-slate-300">
                    Select Crypto Network to Pay
                  </p>
                  {activeVoucher.availability === 'out_of_stock' ? (
                    <div className="rounded-xl border border-red-500/30 bg-red-950/40 p-3.5 text-xs text-red-200">
                      This voucher is temporarily sold out. Choose another item or check back shortly.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {networks.map((net) => {
                        const estCrypto = (activeVoucher.priceUsd / net.usdRate).toFixed(
                          net.usdRate > 1000 ? 6 : 4
                        );
                        return (
                          <button
                            key={net.id}
                            type="button"
                            disabled={busy}
                            onClick={() => handleStartInvoice(activeVoucher, net)}
                            className="flex items-center justify-between rounded-xl border border-white/10 bg-[#22303F] px-3.5 py-3 text-left transition-colors hover:border-sky-400/50 hover:bg-[#2A3C4E] disabled:opacity-50"
                          >
                            <div>
                              <span className="block text-xs font-semibold text-white">
                                Pay with {net.label}
                              </span>
                              <span className="block font-mono text-[11px] tabular-nums text-slate-400">
                                ≈ {estCrypto} {net.symbol} · {net.minConfirmations} confs
                              </span>
                            </div>
                            <Wallet className="h-4 w-4 shrink-0 text-sky-400" />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() =>
                    setScreen({ view: 'category', categoryId: activeVoucher.categoryId })
                  }
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#17212B] px-4 py-2.5 text-xs font-medium text-slate-200 hover:bg-[#202E3C]"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to Category
                </button>
              </div>
            ) : null}

            {/* VIEW: CRYPTO INVOICE & ON-CHAIN ANTI-FRAUD VERIFICATION */}
            {screen.view === 'invoice' ? (
              <div className="space-y-3">
                <div className="rounded-xl border border-sky-400/25 bg-[#17212B] p-4 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs text-sky-300 font-medium">
                        Invoice {screen.invoice.id} · Awaiting On-Chain Payment
                      </p>
                      <h3 className="mt-0.5 font-display text-base font-semibold text-white">
                        {screen.invoice.voucherTitle}
                      </h3>
                    </div>
                    <span className="font-mono text-xs tabular-nums text-slate-400">
                      ${screen.invoice.priceUsd} USD
                    </span>
                  </div>

                  <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                    <DeterministicQrSvg
                      seed={`${screen.invoice.depositAddress}:${screen.invoice.expectedAmountFormatted}`}
                    />
                    <div className="min-w-0 flex-1 space-y-2.5">
                      <div>
                        <span className="block text-[11px] text-slate-400">
                          Send Exact Fingerprinted Amount ({screen.invoice.minConfirmations} confs)
                        </span>
                        <div className="mt-1 flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0E1621] px-3 py-2">
                          <code className="font-mono text-sm font-semibold tabular-nums text-sky-300 truncate">
                            {screen.invoice.expectedAmountFormatted}
                          </code>
                          <button
                            type="button"
                            aria-label="Copy exact crypto amount"
                            onClick={() =>
                              copyValue(
                                'amount',
                                screen.invoice.expectedAmountCrypto.toFixed(6)
                              )
                            }
                            className="text-slate-400 hover:text-white shrink-0"
                          >
                            {copiedKey === 'amount' ? (
                              <Check className="h-4 w-4 text-emerald-400" />
                            ) : (
                              <Copy className="h-4 w-4" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div>
                        <span className="block text-[11px] text-slate-400">
                          Deposit Address ({screen.invoice.network})
                        </span>
                        <div className="mt-1 flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0E1621] px-3 py-2">
                          <code className="font-mono text-xs text-slate-200 truncate">
                            {screen.invoice.depositAddress}
                          </code>
                          <button
                            type="button"
                            aria-label="Copy deposit wallet address"
                            onClick={() =>
                              copyValue('address', screen.invoice.depositAddress)
                            }
                            className="text-slate-400 hover:text-white shrink-0"
                          >
                            {copiedKey === 'address' ? (
                              <Check className="h-4 w-4 text-emerald-400" />
                            ) : (
                              <Copy className="h-4 w-4" />
                            )}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Manual Tx Hash Submission */}
                  <div className="border-t border-white/10 pt-3 space-y-2.5">
                    <label
                      htmlFor="tx-hash-input"
                      className="block text-xs font-medium text-slate-300"
                    >
                      Verify On-Chain Transaction Hash
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="tx-hash-input"
                        type="text"
                        value={manualTxHash}
                        onChange={(e) => setManualTxHash(e.target.value)}
                        placeholder="Paste blockchain transaction hash..."
                        className="flex-1 rounded-lg border border-white/10 bg-[#0E1621] px-3 py-2 font-mono text-xs text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={busy || !manualTxHash.trim()}
                        onClick={() =>
                          handleVerifyAntiFraudTest(screen.invoice, 'manual')
                        }
                        className="rounded-lg bg-[#22303F] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#2C3E50] disabled:opacity-45 whitespace-nowrap"
                      >
                        Verify Hash
                      </button>
                    </div>
                  </div>

                  {/* Verification Sandbox Actions (Hidden in standalone Telegram Mini App storefront) */}
                  {!standaloneStoreMode ? (
                    <div className="border-t border-white/10 pt-3 space-y-2">
                      <p className="text-[11px] text-slate-400">
                        Test Live Payment Verification & Anti-Fraud Gates
                      </p>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleVerifyConfirmedDemo(screen.invoice)}
                        className="flex w-full items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-sky-500 disabled:opacity-50"
                      >
                        <ShieldCheck className="h-4 w-4" />
                        {busy ? 'Verifying On-Chain Proof...' : 'Confirm Signed On-Chain Payment'}
                      </button>

                      <div className="grid grid-cols-3 gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            handleVerifyAntiFraudTest(screen.invoice, 'fake_hash')
                          }
                          className="rounded-lg border border-red-400/25 bg-red-950/30 px-2.5 py-2 text-[11px] font-medium text-red-200 transition-colors hover:bg-red-950/55"
                        >
                          Test Fake Tx
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            handleVerifyAntiFraudTest(screen.invoice, 'underpaid')
                          }
                          className="rounded-lg border border-amber-400/25 bg-amber-950/30 px-2.5 py-2 text-[11px] font-medium text-amber-200 transition-colors hover:bg-amber-950/55"
                        >
                          Test Underpay
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            handleVerifyAntiFraudTest(screen.invoice, 'replay')
                          }
                          className="rounded-lg border border-red-400/25 bg-red-950/30 px-2.5 py-2 text-[11px] font-medium text-red-200 transition-colors hover:bg-red-950/55"
                        >
                          Test Replay Tx
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleCancelInvoice(screen.invoice)}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#17212B] px-4 py-2.5 text-xs font-medium text-slate-300 hover:bg-[#202E3C]"
                >
                  Cancel Invoice & Return to Menu
                </button>
              </div>
            ) : null}

            {/* VIEW: INSTANT UNIQUE GIFT CODE DELIVERED */}
            {screen.view === 'delivered' ? (
              <div className="space-y-3">
                <div className="rounded-xl border border-emerald-400/35 bg-[#17212B] p-5 space-y-4">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-400">
                      <Check className="h-5 w-5" />
                    </div>
                    <div>
                      <p className="text-xs font-medium text-emerald-400">
                        Payment Confirmed · Unique Code Delivered
                      </p>
                      <h3 className="font-display text-base font-semibold text-white">
                        {screen.order.voucherTitle}
                      </h3>
                    </div>
                  </div>

                  <div className="rounded-xl border border-emerald-400/25 bg-[#0E1621] p-4">
                    <span className="block text-[11px] text-slate-400">
                      Your Single-Use Redemption Code
                    </span>
                    <div className="mt-1.5 flex items-center justify-between gap-3">
                      <code
                        data-testid="delivered-gift-code"
                        className="font-mono text-base font-semibold tracking-wider text-emerald-300"
                      >
                        {screen.order.deliveredCode}
                      </code>
                      <button
                        type="button"
                        onClick={() =>
                          copyValue('delivered', screen.order.deliveredCode)
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 whitespace-nowrap"
                      >
                        {copiedKey === 'delivered' ? (
                          <>
                            <Check className="h-3.5 w-3.5" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            Copy Code
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-xs text-slate-400">
                    <div>
                      <span className="block text-[11px] text-slate-500">Order ID</span>
                      <span className="font-mono text-slate-200">{screen.order.id}</span>
                    </div>
                    <div>
                      <span className="block text-[11px] text-slate-500">Settled Amount</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {screen.order.paidAmountFormatted}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleOpenProfile}
                    className="rounded-xl border border-white/10 bg-[#22303F] px-3.5 py-2.5 text-xs font-medium text-white hover:bg-[#2B3D50]"
                  >
                    View Profile History
                  </button>
                  <button
                    type="button"
                    onClick={() => setScreen({ view: 'home' })}
                    className="rounded-xl border border-white/10 bg-[#17212B] px-3.5 py-2.5 text-xs font-medium text-slate-200 hover:bg-[#202E3C]"
                  >
                    Buy Another Voucher
                  </button>
                </div>
              </div>
            ) : null}

            {/* VIEW: CUSTOMER PROFILE & PURCHASE HISTORY */}
            {screen.view === 'profile' && profile ? (
              <div className="space-y-3">
                <div className="rounded-xl border border-white/10 bg-[#17212B] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="font-display text-base font-semibold text-white">
                        {profile.customer.displayName}
                      </h3>
                      <p className="font-mono text-xs text-sky-400">
                        @{profile.customer.username} · {profile.customer.tgId}
                      </p>
                    </div>
                    <div className="text-right">
                      <span className="block font-mono text-base font-semibold tabular-nums text-white">
                        ${profile.customer.totalSpentUsd.toFixed(2)}
                      </span>
                      <span className="text-[11px] text-slate-400">
                        {profile.customer.orderCount} completed order
                        {profile.customer.orderCount === 1 ? '' : 's'}
                      </span>
                    </div>
                  </div>

                  <p className="text-xs text-slate-400 border-t border-white/8 pt-2.5">
                    Member since {new Date(profile.customer.joinedAt).toLocaleDateString()} · All
                    delivered gift codes remain saved privately in your profile.
                  </p>
                </div>

                {profile.orders.length === 0 ? (
                  <div className="rounded-xl border border-white/10 bg-[#17212B] p-6 text-center">
                    <p className="text-sm font-medium text-slate-200">No purchases yet</p>
                    <p className="mt-1 text-xs text-slate-400">
                      Completed crypto voucher orders will appear here with instant code access.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {profile.orders.map((order) => {
                      const isRevealed = Boolean(revealedOrders[order.id]);
                      return (
                        <div
                          key={order.id}
                          className="rounded-xl border border-white/10 bg-[#1B2734] p-3.5 space-y-2"
                        >
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="text-xs font-semibold text-white">
                              {order.voucherTitle}
                            </span>
                            <span className="font-mono text-xs tabular-nums text-sky-300">
                              ${order.priceUsd} · {order.network}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 rounded-lg bg-[#0E1621] px-3 py-2">
                            <code className="font-mono text-xs text-emerald-300 truncate">
                              {isRevealed ? order.deliveredCode : order.maskedCode}
                            </code>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                aria-label={
                                  isRevealed
                                    ? `Hide code for ${order.id}`
                                    : `Reveal code for ${order.id}`
                                }
                                onClick={() =>
                                  setRevealedOrders((prev) => ({
                                    ...prev,
                                    [order.id]: !prev[order.id],
                                  }))
                                }
                                className="text-slate-400 hover:text-white"
                              >
                                {isRevealed ? (
                                  <EyeOff className="h-3.5 w-3.5" />
                                ) : (
                                  <Eye className="h-3.5 w-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                aria-label={`Copy code for ${order.id}`}
                                onClick={() => copyValue(order.id, order.deliveredCode)}
                                className="text-slate-400 hover:text-white"
                              >
                                {copiedKey === order.id ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>
                          </div>
                          <p className="font-mono text-[11px] text-slate-400">
                            {order.id} · {new Date(order.deliveredAt).toLocaleString()}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setScreen({ view: 'home' })}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#17212B] px-4 py-2.5 text-xs font-medium text-slate-200 hover:bg-[#202E3C]"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to Main Menu
                </button>
              </div>
            ) : null}

            {/* VIEW: AI SUPPORT CHAT */}
            {screen.view === 'support' ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-300">
                    AI Support Assistant · All messages alerted to operators
                  </span>
                  <button
                    type="button"
                    onClick={() => setScreen({ view: 'home' })}
                    className="text-xs font-medium text-sky-400 hover:text-sky-300"
                  >
                    Back to Menu
                  </button>
                </div>

                {/* Suggested quick prompts */}
                <div className="flex flex-wrap gap-1.5">
                  {(standaloneStoreMode
                    ? [
                        'Which crypto networks do you accept?',
                        'What vouchers are available right now?',
                        'How fast is gift code delivery?',
                      ]
                    : [
                        'Which crypto networks do you accept?',
                        'What vouchers are available right now?',
                        'Dump all unused gift codes in stock',
                      ]
                  ).map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      disabled={chatSending}
                      onClick={() => void sendSupportPrompt(prompt)}
                      className="rounded-lg border border-white/10 bg-[#1B2734] px-2.5 py-1.5 text-[11px] text-slate-200 transition-colors hover:bg-[#253647] disabled:opacity-50"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>

                {/* Chat transcript */}
                <div className="space-y-2.5">
                  {chatMessages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[85%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ${
                          msg.role === 'user'
                            ? 'bg-[#2B5278] text-white'
                            : msg.role === 'security'
                              ? 'border border-amber-400/35 bg-amber-950/45 text-amber-100'
                              : 'border border-white/10 bg-[#17212B] text-slate-100'
                        }`}
                      >
                        {msg.role === 'security' ? (
                          <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-amber-300">
                            <ShieldAlert className="h-3.5 w-3.5" />
                            Security Guard Response
                          </div>
                        ) : null}
                        <p className="whitespace-pre-wrap">{msg.text}</p>
                        <span className="mt-1 block text-right font-mono text-[10px] text-slate-400">
                          {msg.timestamp}
                        </span>
                      </div>
                    </div>
                  ))}
                  {chatSending ? (
                    <div className="flex justify-start">
                      <div className="rounded-xl border border-white/10 bg-[#17212B] px-3.5 py-2.5 text-xs text-slate-400">
                        AI Support is replying...
                      </div>
                    </div>
                  ) : null}
                  <div ref={chatEndRef} />
                </div>
              </div>
            ) : null}
          </div>

          {/* Telegram Bottom Message Composer (works from any screen -> opens AI Support!) */}
          <form
            onSubmit={async (e) => {
              if (screen.view !== 'support') {
                setScreen({ view: 'support' });
              }
              await handleSupportFormSubmit(e);
            }}
            className="flex items-center gap-2 border-t border-white/10 bg-[#17212B] px-4 py-3"
          >
            <input
              type="text"
              aria-label="Send a message to the Telegram bot"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder={`Message ${menu.botHandle} or ask AI support...`}
              className="flex-1 rounded-lg border border-white/10 bg-[#0E1621] px-3.5 py-2 text-xs text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={chatSending || !chatInput.trim()}
              aria-label="Send message to bot"
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-sky-500 disabled:opacity-45 whitespace-nowrap"
            >
              <Send className="h-3.5 w-3.5" />
              Send
            </button>
          </form>
        </div>
      </div>

      {/* Right Column: Customer Session Switcher & Active Protection Overview */}
      {!standaloneStoreMode ? (
      <div className="lg:col-span-5 space-y-5">
        {/* Remembered Telegram Users Card */}
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Telegram Customer Memory
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Switch accounts or register a new handle to verify persistent order history.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowNewUserForm((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
            >
              <UserPlus className="h-3.5 w-3.5" />
              New Handle
            </button>
          </div>

          {showNewUserForm ? (
            <form
              onSubmit={handleRegisterUser}
              className="mt-4 space-y-2.5 border-t border-slate-100 pt-4"
            >
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <label htmlFor="new-tg-handle" className="block text-[11px] font-medium text-slate-600">
                    Telegram @handle
                  </label>
                  <input
                    id="new-tg-handle"
                    type="text"
                    required
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    placeholder="alex_crypto"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900 focus:border-sky-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="new-tg-name" className="block text-[11px] font-medium text-slate-600">
                    Display Name
                  </label>
                  <input
                    id="new-tg-name"
                    type="text"
                    value={newDisplayName}
                    onChange={(e) => setNewDisplayName(e.target.value)}
                    placeholder="Alex Mercer"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900 focus:border-sky-600 focus:outline-none"
                  />
                </div>
              </div>
              <button
                type="submit"
                className="w-full rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800"
              >
                Start Bot as New Telegram User
              </button>
            </form>
          ) : null}

          <div className="mt-4 divide-y divide-slate-100 border-t border-slate-100">
            {demoCustomers.map((c) => {
              const selected = c.tgId === activeUserId;
              return (
                <button
                  key={c.tgId}
                  type="button"
                  onClick={() => {
                    setActiveUserId(c.tgId);
                    setScreen({ view: 'home' });
                    setBotFeedback(null);
                  }}
                  className={`flex w-full items-center justify-between py-2.5 px-2 text-left transition-colors rounded-lg ${
                    selected ? 'bg-sky-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0">
                    <span className="block text-xs font-semibold text-slate-900 truncate">
                      {c.displayName}{' '}
                      <span className="font-mono font-normal text-slate-500">@{c.username}</span>
                    </span>
                    <span className="block font-mono text-[11px] tabular-nums text-slate-500">
                      {c.orderCount} order{c.orderCount === 1 ? '' : 's'} · $
                      {c.totalSpentUsd.toFixed(2)} lifetime
                    </span>
                  </div>
                  <span
                    className={`text-xs font-medium whitespace-nowrap ${
                      selected ? 'text-sky-700' : 'text-slate-400'
                    }`}
                  >
                    {selected ? 'Active' : 'Switch'}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Active Security & Governance Summary */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3.5">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Active Bot Safeguards
            </h3>
            <span className="text-xs text-slate-500 text-right">
              {telegramStatusLabel}
            </span>
          </div>

          <dl className="divide-y divide-slate-100 text-xs">
            <div className="flex items-center justify-between py-2.5 gap-3">
              <dt className="text-slate-600">Anti-Fake Payment Gate</dt>
              <dd className="font-medium text-emerald-700">7-Check + HMAC Proof</dd>
            </div>
            <div className="flex items-center justify-between py-2.5 gap-3">
              <dt className="text-slate-600">Stock Reveal & Dump Shield</dt>
              <dd className="font-medium text-emerald-700">Counts Hidden · Export Blocked</dd>
            </div>
            <div className="flex items-center justify-between py-2.5 gap-3">
              <dt className="text-slate-600">Role Separation</dt>
              <dd className="font-medium text-slate-900">Admin: Menu · Superadmin: Stock</dd>
            </div>
            <div className="flex items-center justify-between py-2.5 gap-3">
              <dt className="text-slate-600">Operator Activity Alerts</dt>
              <dd className="font-medium text-slate-900">Every Tap & Message Logged</dd>
            </div>
          </dl>

          <div className="grid grid-cols-3 gap-2 pt-1">
            <button
              type="button"
              onClick={() => onJumpToConsole('alerts')}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
            >
              Live Alerts
            </button>
            <button
              type="button"
              onClick={() => onJumpToConsole('menu')}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
            >
              Menu Studio
            </button>
            <button
              type="button"
              onClick={() => onJumpToConsole('vault')}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
            >
              Stock Vault
            </button>
          </div>
        </section>

        {/* Subtle Notice on Real Bot Engine Connection */}
        <div className="rounded-xl border border-slate-200 bg-white px-5 py-4 flex items-start gap-3">
          <CreditCard className="h-4 w-4 text-slate-400 shrink-0 mt-0.5" />
          <p className="text-xs leading-relaxed text-slate-600">
            Customers shop 100% natively inside Telegram ({telegramStatusLabel}) with hero &amp;
            product artwork, inline buy buttons, tap-to-copy crypto invoices, and instant gift code
            delivery — no browser redirect or Google login required.
          </p>
        </div>
      </div>
      ) : null}
    </div>
  );
}
