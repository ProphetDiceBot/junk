import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AdminAlertEvent,
  AdminOrderView,
  AlertCategory,
  AlertSeverity,
  AvailabilityStatus,
  BotMenuConfig,
  CryptoInvoice,
  CryptoNetworkConfig,
  CryptoNetworkId,
  CustomerOrderView,
  MaskedStockCodeRecord,
  MenuCategory,
  PaymentVerificationPayload,
  PaymentVerificationResult,
  PublicMenuConfig,
  PublicVoucherItem,
  PurchaseOrder,
  SecuritySettings,
  StockCodeRecord,
  StockSkuSummary,
  TelegramCustomer,
  UserRole,
  VoucherItem,
} from '../shared/types.ts';
import {
  SlidingWindowRateLimiter,
  hashPasscode,
  maskGiftCode,
  signPaymentSettlement,
  validateTxHashFormat,
  verifyPasscodeHash,
  verifyPaymentSettlementSignature,
} from './securityGuard.ts';
import { verifyOnChainTransaction } from './blockchainVerifier.ts';
import { isValidArtworkUrl } from './mediaStore.ts';

export interface VaultCredentialsState {
  claimed: boolean;
  adminPasscodeHash: string | null;
  superadminPasscodeHash: string | null;
  claimedAt: string | null;
}

export interface VaultStoreState {
  menu: BotMenuConfig;
  networks: CryptoNetworkConfig[];
  stockCodes: StockCodeRecord[];
  customers: TelegramCustomer[];
  invoices: CryptoInvoice[];
  orders: PurchaseOrder[];
  usedTxHashes: string[];
  alerts: AdminAlertEvent[];
  security: SecuritySettings;
  credentials: VaultCredentialsState;
}

const DEFAULT_HERO_BANNER = '/src/assets/images/bot_hero_banner_1795855412203.jpg';
const ARTWORK_GAMING = '/src/assets/images/voucher_gaming_pack_1795855413391.jpg';
const ARTWORK_STREAMING = '/src/assets/images/voucher_streaming_pass_1795855414814.jpg';
const ARTWORK_CLOUD = '/src/assets/images/voucher_cloud_credit_1795855416184.jpg';

export function createInitialVaultState(): VaultStoreState {
  const now = Date.now();
  const iso = (offsetMinutes: number) => new Date(now - offsetMinutes * 60_000).toISOString();

  const categories: MenuCategory[] = [
    {
      id: 'cat_gaming',
      label: 'Gaming & Top-Ups',
      description: 'Instant global console and PC storefront gift vouchers.',
      sortOrder: 1,
      visible: true,
    },
    {
      id: 'cat_streaming',
      label: 'Streaming & Media',
      description: 'Ad-free entertainment passes delivered within seconds.',
      sortOrder: 2,
      visible: true,
    },
    {
      id: 'cat_cloud',
      label: 'Cloud & Retail',
      description: 'Developer cloud credits and global digital retail cards.',
      sortOrder: 3,
      visible: true,
    },
  ];

  const vouchers: VoucherItem[] = [
    {
      id: 'vch_steam_50',
      categoryId: 'cat_gaming',
      title: 'Steam Wallet $50',
      subtitle: 'Global PC Storefront Key',
      description: 'Redeemable directly on Steam accounts worldwide for games, DLC, and wallet funds.',
      priceUsd: 50,
      denominationLabel: '$50 USD',
      regionLabel: 'Global',
      artworkUrl: ARTWORK_GAMING,
      featured: true,
      active: true,
      sortOrder: 1,
    },
    {
      id: 'vch_psn_100',
      categoryId: 'cat_gaming',
      title: 'PlayStation Store $100',
      subtitle: 'Instant PSN Balance Code',
      description: 'Official 12-character PlayStation Store digital voucher code for PS5 & PS4.',
      priceUsd: 98,
      denominationLabel: '$100 USD',
      regionLabel: 'US / Global',
      artworkUrl: ARTWORK_GAMING,
      featured: true,
      active: true,
      sortOrder: 2,
    },
    {
      id: 'vch_netflix_30',
      categoryId: 'cat_streaming',
      title: 'Netflix Gift Pass $30',
      subtitle: 'UHD Streaming Credit',
      description: 'Apply directly to any new or existing Netflix subscription with zero card required.',
      priceUsd: 30,
      denominationLabel: '$30 USD',
      regionLabel: 'Global',
      artworkUrl: ARTWORK_STREAMING,
      featured: true,
      active: true,
      sortOrder: 3,
    },
    {
      id: 'vch_spotify_6m',
      categoryId: 'cat_streaming',
      title: 'Spotify Premium 6 Months',
      subtitle: 'Individual Plan Voucher',
      description: 'Six months of uninterrupted lossless audio and offline playlists via single gift key.',
      priceUsd: 59,
      denominationLabel: '6 Months',
      regionLabel: 'Global',
      artworkUrl: ARTWORK_STREAMING,
      featured: false,
      active: true,
      sortOrder: 4,
    },
    {
      id: 'vch_aws_100',
      categoryId: 'cat_cloud',
      title: 'Cloud Compute Credit $100',
      subtitle: 'Developer Sandbox & GPU',
      description: 'Prepaid infrastructure voucher for compute instances, storage, and managed APIs.',
      priceUsd: 95,
      denominationLabel: '$100 Credit',
      regionLabel: 'Global',
      artworkUrl: ARTWORK_CLOUD,
      featured: true,
      active: true,
      sortOrder: 5,
    },
    {
      id: 'vch_amzn_25',
      categoryId: 'cat_cloud',
      title: 'Amazon Digital Gift $25',
      subtitle: 'Instant Claim Code',
      description: 'Never-expiring digital gift balance delivered immediately after on-chain confirmation.',
      priceUsd: 25,
      denominationLabel: '$25 USD',
      regionLabel: 'US Store',
      artworkUrl: ARTWORK_CLOUD,
      featured: false,
      active: true,
      sortOrder: 6,
    },
  ];

  const stockCodes: StockCodeRecord[] = [
    // Steam $50 (4 available, 1 delivered)
    { id: 'stk_01', voucherId: 'vch_steam_50', code: 'STM5-K8Q2-M9X4-R7LP', status: 'available', addedAt: iso(420), addedBy: 'superadmin' },
    { id: 'stk_02', voucherId: 'vch_steam_50', code: 'STM5-W3N9-P2V8-D6YT', status: 'available', addedAt: iso(420), addedBy: 'superadmin' },
    { id: 'stk_03', voucherId: 'vch_steam_50', code: 'STM5-H4C7-J8B1-F5ZN', status: 'available', addedAt: iso(420), addedBy: 'superadmin' },
    { id: 'stk_04', voucherId: 'vch_steam_50', code: 'STM5-Q9T1-L6W3-X2MK', status: 'available', addedAt: iso(420), addedBy: 'superadmin' },
    {
      id: 'stk_05',
      voucherId: 'vch_steam_50',
      code: 'STM5-V7B2-N4R9-C8HJ',
      status: 'delivered',
      addedAt: iso(500),
      addedBy: 'superadmin',
      deliveredAt: iso(95),
      deliveredToUserId: 'tg_704192',
      orderId: 'ORD-882104',
    },
    // PSN $100 (2 available — shows Low Stock to customers without exposing count)
    { id: 'stk_06', voucherId: 'vch_psn_100', code: 'PSN1-9X4L-2M7P-8K3Q', status: 'available', addedAt: iso(380), addedBy: 'superadmin' },
    { id: 'stk_07', voucherId: 'vch_psn_100', code: 'PSN1-6V2N-5R8T-4W9Z', status: 'available', addedAt: iso(380), addedBy: 'superadmin' },
    // Netflix $30 (3 available, 1 delivered)
    { id: 'stk_08', voucherId: 'vch_netflix_30', code: 'NFLX-3P8M-7Q2K-5V9R', status: 'available', addedAt: iso(340), addedBy: 'superadmin' },
    { id: 'stk_09', voucherId: 'vch_netflix_30', code: 'NFLX-8W4J-2N6H-9C3T', status: 'available', addedAt: iso(340), addedBy: 'superadmin' },
    { id: 'stk_10', voucherId: 'vch_netflix_30', code: 'NFLX-5R9L-4X7B-1M8D', status: 'available', addedAt: iso(340), addedBy: 'superadmin' },
    {
      id: 'stk_11',
      voucherId: 'vch_netflix_30',
      code: 'NFLX-2K7F-9H4P-6T1W',
      status: 'delivered',
      addedAt: iso(500),
      addedBy: 'superadmin',
      deliveredAt: iso(48),
      deliveredToUserId: 'tg_519084',
      orderId: 'ORD-882119',
    },
    // Spotify 6m (3 available)
    { id: 'stk_12', voucherId: 'vch_spotify_6m', code: 'SPT6-7M2X-4P9L-8R3K', status: 'available', addedAt: iso(310), addedBy: 'superadmin' },
    { id: 'stk_13', voucherId: 'vch_spotify_6m', code: 'SPT6-1V5N-8C2Q-3W6H', status: 'available', addedAt: iso(310), addedBy: 'superadmin' },
    { id: 'stk_14', voucherId: 'vch_spotify_6m', code: 'SPT6-9T4B-6K1J-7D5M', status: 'available', addedAt: iso(310), addedBy: 'superadmin' },
    // Cloud Credit $100 (3 available)
    { id: 'stk_15', voucherId: 'vch_aws_100', code: 'CLD1-4H8V-9N2W-6P5X', status: 'available', addedAt: iso(290), addedBy: 'superadmin' },
    { id: 'stk_16', voucherId: 'vch_aws_100', code: 'CLD1-2R7Q-5L3M-8K1C', status: 'available', addedAt: iso(290), addedBy: 'superadmin' },
    { id: 'stk_17', voucherId: 'vch_aws_100', code: 'CLD1-6W9D-3F8T-4J2N', status: 'available', addedAt: iso(290), addedBy: 'superadmin' },
    // Amazon $25 (4 available)
    { id: 'stk_18', voucherId: 'vch_amzn_25', code: 'AMZN-8K3P-2M9V-7R4Q', status: 'available', addedAt: iso(260), addedBy: 'superadmin' },
    { id: 'stk_19', voucherId: 'vch_amzn_25', code: 'AMZN-5N7T-9C4L-1W8X', status: 'available', addedAt: iso(260), addedBy: 'superadmin' },
    { id: 'stk_20', voucherId: 'vch_amzn_25', code: 'AMZN-3J6H-4B2K-9P5M', status: 'available', addedAt: iso(260), addedBy: 'superadmin' },
    { id: 'stk_21', voucherId: 'vch_amzn_25', code: 'AMZN-7Q1R-8V5N-6D3W', status: 'available', addedAt: iso(260), addedBy: 'superadmin' },
  ];

  const networks: CryptoNetworkConfig[] = [
    {
      id: 'USDT_TRC20',
      label: 'USDT (TRC-20)',
      symbol: 'USDT',
      networkName: 'TRON TRC-20',
      depositAddress: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE',
      usdRate: 1.0,
      minConfirmations: 19,
      enabled: true,
    },
    {
      id: 'BTC',
      label: 'Bitcoin (BTC)',
      symbol: 'BTC',
      networkName: 'Bitcoin Mainnet',
      depositAddress: 'bc1qvaultdrop9x8k2m4p7r3t5w6y8z0a4c2e9f7h',
      usdRate: 92450,
      minConfirmations: 2,
      enabled: true,
    },
    {
      id: 'ETH',
      label: 'Ethereum (ETH)',
      symbol: 'ETH',
      networkName: 'Ethereum Mainnet',
      depositAddress: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
      usdRate: 3420,
      minConfirmations: 12,
      enabled: true,
    },
    {
      id: 'SOL',
      label: 'Solana (SOL)',
      symbol: 'SOL',
      networkName: 'Solana Mainnet',
      depositAddress: '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU',
      usdRate: 198.5,
      minConfirmations: 31,
      enabled: true,
    },
    {
      id: 'LTC',
      label: 'Litecoin (LTC)',
      symbol: 'LTC',
      networkName: 'Litecoin Mainnet',
      depositAddress: 'ltc1q8m4p9r2t6w3x7y5z0c2v4b6n8m0q2w4e6r8',
      usdRate: 94.2,
      minConfirmations: 6,
      enabled: true,
    },
  ];

  const customers: TelegramCustomer[] = [
    {
      tgId: 'tg_704192',
      username: 'elena_v',
      displayName: 'Elena Vance',
      joinedAt: iso(1440),
      lastActiveAt: iso(18),
      totalSpentUsd: 50,
      orderCount: 1,
      interactionCount: 11,
      riskScore: 0,
      flagged: false,
    },
    {
      tgId: 'tg_519084',
      username: 'marcus_k',
      displayName: 'Marcus Klein',
      joinedAt: iso(980),
      lastActiveAt: iso(46),
      totalSpentUsd: 30,
      orderCount: 1,
      interactionCount: 7,
      riskScore: 0,
      flagged: false,
    },
    {
      tgId: 'tg_930411',
      username: 'nadia_s',
      displayName: 'Nadia Sato',
      joinedAt: iso(220),
      lastActiveAt: iso(12),
      totalSpentUsd: 0,
      orderCount: 0,
      interactionCount: 3,
      riskScore: 0,
      flagged: false,
    },
  ];

  const orders: PurchaseOrder[] = [
    {
      id: 'ORD-882104',
      invoiceId: 'INV-401920',
      userId: 'tg_704192',
      username: 'elena_v',
      voucherId: 'vch_steam_50',
      voucherTitle: 'Steam Wallet $50',
      denominationLabel: '$50 USD',
      priceUsd: 50,
      network: 'USDT_TRC20',
      paidAmountFormatted: '50.002418 USDT',
      txHash: 'a91f4d2c7e8b301955c6e4a8d2f109b7c4e2a1f8b6d3c5e7a9b1c2d3e4f5a6b7',
      deliveredCode: 'STM5-V7B2-N4R9-C8HJ',
      deliveredAt: iso(95),
    },
    {
      id: 'ORD-882119',
      invoiceId: 'INV-401955',
      userId: 'tg_519084',
      username: 'marcus_k',
      voucherId: 'vch_netflix_30',
      voucherTitle: 'Netflix Gift Pass $30',
      denominationLabel: '$30 USD',
      priceUsd: 30,
      network: 'ETH',
      paidAmountFormatted: '0.008774 ETH',
      txHash: '0x7c8e9f1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6',
      deliveredCode: 'NFLX-2K7F-9H4P-6T1W',
      deliveredAt: iso(48),
    },
  ];

  const alerts: AdminAlertEvent[] = [
    {
      id: 'alt_101',
      timestamp: iso(95),
      category: 'purchase',
      severity: 'success',
      userId: 'tg_704192',
      username: 'elena_v',
      action: 'PAYMENT_CONFIRMED',
      summary: '@elena_v purchased Steam Wallet $50 via USDT (TRC-20)',
      detail: 'Order ORD-882104 verified on-chain (24 confs). Unique code delivered atomically.',
      notifiedRoles: ['admin', 'superadmin'],
      forwardedToTelegram: false,
    },
    {
      id: 'alt_102',
      timestamp: iso(48),
      category: 'purchase',
      severity: 'success',
      userId: 'tg_519084',
      username: 'marcus_k',
      action: 'PAYMENT_CONFIRMED',
      summary: '@marcus_k purchased Netflix Gift Pass $30 via ETH',
      detail: 'Order ORD-882119 verified on-chain (18 confs). Unique code delivered atomically.',
      notifiedRoles: ['admin', 'superadmin'],
      forwardedToTelegram: false,
    },
    {
      id: 'alt_103',
      timestamp: iso(12),
      category: 'interaction',
      severity: 'info',
      userId: 'tg_930411',
      username: 'nadia_s',
      action: 'MENU_BROWSE',
      summary: '@nadia_s opened category Gaming & Top-Ups',
      detail: 'Viewed available catalog via inline button menu.',
      notifiedRoles: ['admin', 'superadmin'],
      forwardedToTelegram: false,
    },
  ];

  return {
    menu: {
      botName: 'VaultDrop Store',
      botHandle: '@VaultDropVoucherBot',
      welcomeTitle: 'Instant Digital Vouchers',
      welcomeSubtitle:
        'Verified crypto checkout with automatic single-use gift code delivery and full purchase history.',
      heroBannerUrl: DEFAULT_HERO_BANNER,
      gridColumns: 2,
      supportGreeting:
        'Ask about supported crypto networks, voucher regions, delivery times, or your past orders.',
      showFeaturedStrip: true,
      categories,
      vouchers,
    },
    networks,
    stockCodes,
    customers,
    invoices: [],
    orders,
    usedTxHashes: orders.map((o) => o.txHash.toLowerCase()),
    alerts,
    security: {
      maxActiveInvoicesPerUser: 2,
      rateLimitMaxActionsPerMinute: 35,
      antiDumpProtectionEnabled: true,
      requireSignedWebhookProof: true,
      telegramAlertsEnabled: true,
      adminChatIds: (process.env.TELEGRAM_ADMIN_CHAT_IDS || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      superadminChatIds: (process.env.TELEGRAM_SUPERADMIN_CHAT_IDS || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    },
    credentials: {
      claimed: false,
      adminPasscodeHash: null,
      superadminPasscodeHash: null,
      claimedAt: null,
    },
  };
}

export type AlertListener = (event: AdminAlertEvent) => void;

export class VaultEngine {
  private state: VaultStoreState;
  private persistPath: string | null;
  private rateLimiter = new SlidingWindowRateLimiter();
  private alertListeners = new Set<AlertListener>();

  constructor(options?: { persistPath?: string | null; initialState?: VaultStoreState }) {
    this.persistPath = options?.persistPath ?? null;
    if (options?.initialState) {
      this.state = options.initialState;
    } else if (this.persistPath && fs.existsSync(this.persistPath)) {
      try {
        const raw = fs.readFileSync(this.persistPath, 'utf8');
        const parsed = JSON.parse(raw) as VaultStoreState;
        this.state = {
          ...createInitialVaultState(),
          ...parsed,
        };
      } catch {
        this.state = createInitialVaultState();
      }
    } else {
      this.state = createInitialVaultState();
    }
  }

  private save(): void {
    if (!this.persistPath) return;
    const dir = path.dirname(this.persistPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmpPath = `${this.persistPath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.persistPath);
  }

  onAlert(listener: AlertListener): () => void {
    this.alertListeners.add(listener);
    return () => this.alertListeners.delete(listener);
  }

  private emitAlert(params: {
    category: AlertCategory;
    severity: AlertSeverity;
    userId: string;
    username: string;
    action: string;
    summary: string;
    detail?: string;
  }): AdminAlertEvent {
    const event: AdminAlertEvent = {
      id: `alt_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      timestamp: new Date().toISOString(),
      category: params.category,
      severity: params.severity,
      userId: params.userId,
      username: params.username,
      action: params.action,
      summary: params.summary,
      detail: params.detail,
      notifiedRoles: ['admin', 'superadmin'],
      forwardedToTelegram: false,
    };
    this.state.alerts.unshift(event);
    if (this.state.alerts.length > 250) {
      this.state.alerts = this.state.alerts.slice(0, 250);
    }
    this.save();
    for (const listener of this.alertListeners) {
      try {
        listener(event);
      } catch {
        // Isolate listener failures
      }
    }
    return event;
  }

  markAlertForwarded(alertId: string): void {
    const found = this.state.alerts.find((a) => a.id === alertId);
    if (found) {
      found.forwardedToTelegram = true;
      this.save();
    }
  }

  // =========================================================================
  // RBAC & Credentials (SecureCoder First-Run Claim + Env Passcode Override)
  // =========================================================================

  getCredentialsStatus(): {
    hasEnvAdminPasscode: boolean;
    hasEnvSuperadminPasscode: boolean;
    claimed: boolean;
  } {
    return {
      hasEnvAdminPasscode: Boolean(process.env.ADMIN_PASSCODE?.trim()),
      hasEnvSuperadminPasscode: Boolean(process.env.SUPERADMIN_PASSCODE?.trim()),
      claimed: this.state.credentials.claimed,
    };
  }

  claimInitialCredentials(adminPasscode: string, superadminPasscode: string): {
    ok: boolean;
    error?: string;
  } {
    if (process.env.ADMIN_PASSCODE?.trim() || process.env.SUPERADMIN_PASSCODE?.trim()) {
      return { ok: false, error: 'Passcodes are already configured via server environment variables.' };
    }
    if (this.state.credentials.claimed) {
      return { ok: false, error: 'Admin and Superadmin credentials have already been claimed.' };
    }
    if (adminPasscode.trim().length < 6 || superadminPasscode.trim().length < 6) {
      return { ok: false, error: 'Both passcodes must be at least 6 characters.' };
    }
    if (adminPasscode.trim() === superadminPasscode.trim()) {
      return {
        ok: false,
        error: 'Admin and Superadmin passcodes must be different to preserve role separation.',
      };
    }

    this.state.credentials = {
      claimed: true,
      adminPasscodeHash: hashPasscode(adminPasscode.trim()),
      superadminPasscodeHash: hashPasscode(superadminPasscode.trim()),
      claimedAt: new Date().toISOString(),
    };
    this.save();
    this.emitAlert({
      category: 'system',
      severity: 'info',
      userId: 'system',
      username: 'system',
      action: 'CREDENTIALS_CLAIMED',
      summary: 'Initial Admin and Superadmin credentials configured securely.',
    });
    return { ok: true };
  }

  verifyRolePasscode(role: 'admin' | 'superadmin', passcode: string): boolean {
    const clean = passcode.trim();
    if (!clean) return false;
    const envCode =
      role === 'superadmin'
        ? process.env.SUPERADMIN_PASSCODE?.trim()
        : process.env.ADMIN_PASSCODE?.trim();
    if (envCode) {
      const a = Buffer.from(clean, 'utf8');
      const b = Buffer.from(envCode, 'utf8');
      if (a.length !== b.length) return false;
      return crypto.timingSafeEqual(a, b);
    }
    const storedHash =
      role === 'superadmin'
        ? this.state.credentials.superadminPasscodeHash
        : this.state.credentials.adminPasscodeHash;
    if (!storedHash) return false;
    return verifyPasscodeHash(clean, storedHash);
  }

  // =========================================================================
  // Availability & Anti-Stock-Reveal Projection
  // =========================================================================

  private computeAvailability(voucherId: string): AvailabilityStatus {
    let available = 0;
    for (const s of this.state.stockCodes) {
      if (s.voucherId === voucherId && s.status === 'available') {
        available += 1;
      }
    }
    if (available === 0) return 'out_of_stock';
    if (available <= 2) return 'low_stock';
    return 'in_stock';
  }

  /** Safe catalog returned to Customers & Admins — NEVER exposes stock integer or raw codes */
  getPublicMenu(includeInactive = false): PublicMenuConfig {
    const vouchers: PublicVoucherItem[] = this.state.menu.vouchers
      .filter((v) => (includeInactive ? true : v.active))
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((v) => ({
        ...v,
        availability: this.computeAvailability(v.id),
      }));

    const categories = this.state.menu.categories
      .filter((c) => (includeInactive ? true : c.visible))
      .sort((a, b) => a.sortOrder - b.sortOrder);

    return {
      botName: this.state.menu.botName,
      botHandle: this.state.menu.botHandle,
      welcomeTitle: this.state.menu.welcomeTitle,
      welcomeSubtitle: this.state.menu.welcomeSubtitle,
      heroBannerUrl: this.state.menu.heroBannerUrl,
      gridColumns: this.state.menu.gridColumns,
      supportGreeting: this.state.menu.supportGreeting,
      showFeaturedStrip: this.state.menu.showFeaturedStrip,
      categories,
      vouchers,
    };
  }

  getEnabledNetworks(): CryptoNetworkConfig[] {
    return this.state.networks.filter((n) => n.enabled);
  }

  getAllNetworksForSuperadmin(role: UserRole): CryptoNetworkConfig[] {
    if (role !== 'superadmin') {
      throw new Error('FORBIDDEN_SUPERADMIN_ONLY');
    }
    return this.state.networks;
  }

  // =========================================================================
  // Customer Memory, Profiles & Interactions
  // =========================================================================

  ensureCustomer(tgId: string, username: string, displayName: string): TelegramCustomer {
    const cleanUsername = username.replace(/^@+/, '').trim() || `user_${tgId.slice(-4)}`;
    let existing = this.state.customers.find((c) => c.tgId === tgId);
    const nowIso = new Date().toISOString();
    if (!existing) {
      existing = {
        tgId,
        username: cleanUsername,
        displayName: displayName.trim() || cleanUsername,
        joinedAt: nowIso,
        lastActiveAt: nowIso,
        totalSpentUsd: 0,
        orderCount: 0,
        interactionCount: 0,
        riskScore: 0,
        flagged: false,
      };
      this.state.customers.unshift(existing);
      this.emitAlert({
        category: 'interaction',
        severity: 'info',
        userId: existing.tgId,
        username: existing.username,
        action: 'USER_REGISTERED',
        summary: `New Telegram user @${existing.username} started the bot`,
        detail: `Profile initialized (${existing.displayName}, ID ${existing.tgId}).`,
      });
    } else {
      existing.lastActiveAt = nowIso;
    }
    this.save();
    return existing;
  }

  listDemoCustomers(): Array<Pick<TelegramCustomer, 'tgId' | 'username' | 'displayName' | 'orderCount' | 'totalSpentUsd'>> {
    return this.state.customers.map((c) => ({
      tgId: c.tgId,
      username: c.username,
      displayName: c.displayName,
      orderCount: c.orderCount,
      totalSpentUsd: c.totalSpentUsd,
    }));
  }

  recordUserInteraction(
    userId: string,
    action: string,
    summary: string,
    detail?: string,
    category: AlertCategory = 'interaction',
    severity: AlertSeverity = 'info'
  ): { allowed: boolean; retryAfterSec?: number; alert?: AdminAlertEvent } {
    const customer = this.state.customers.find((c) => c.tgId === userId);
    if (!customer) {
      return { allowed: false };
    }
    const rate = this.rateLimiter.check(
      `user:${userId}`,
      this.state.security.rateLimitMaxActionsPerMinute
    );
    if (!rate.allowed) {
      customer.riskScore += 15;
      if (customer.riskScore >= 40) customer.flagged = true;
      const alert = this.emitAlert({
        category: 'security',
        severity: 'warning',
        userId: customer.tgId,
        username: customer.username,
        action: 'RATE_LIMIT_TRIGGERED',
        summary: `Rate limit triggered for @${customer.username}`,
        detail: `Exceeded ${this.state.security.rateLimitMaxActionsPerMinute} actions/min. Cooldown ${rate.retryAfterSec}s.`,
      });
      return { allowed: false, retryAfterSec: rate.retryAfterSec, alert };
    }

    customer.lastActiveAt = new Date().toISOString();
    customer.interactionCount += 1;
    if (severity === 'critical') {
      customer.riskScore += 30;
      customer.flagged = true;
    } else if (severity === 'warning') {
      customer.riskScore += 10;
      if (customer.riskScore >= 40) customer.flagged = true;
    }

    const alert = this.emitAlert({
      category,
      severity,
      userId: customer.tgId,
      username: customer.username,
      action,
      summary,
      detail,
    });
    return { allowed: true, alert };
  }

  getCustomerProfile(userId: string): {
    customer: TelegramCustomer;
    orders: CustomerOrderView[];
    pendingInvoices: CryptoInvoice[];
  } | null {
    const customer = this.state.customers.find((c) => c.tgId === userId);
    if (!customer) return null;
    const orders: CustomerOrderView[] = this.state.orders
      .filter((o) => o.userId === userId)
      .sort((a, b) => b.deliveredAt.localeCompare(a.deliveredAt))
      .map((o) => ({
        ...o,
        maskedCode: maskGiftCode(o.deliveredCode),
      }));
    const now = Date.now();
    const pendingInvoices = this.state.invoices.filter(
      (inv) => inv.userId === userId && inv.status === 'pending' && new Date(inv.expiresAt).getTime() > now
    );
    return { customer, orders, pendingInvoices };
  }

  // =========================================================================
  // Crypto Checkout & Anti-Fake-Payment Verification
  // =========================================================================

  createInvoice(userId: string, voucherId: string, networkId: CryptoNetworkId): {
    ok: boolean;
    error?: string;
    invoice?: CryptoInvoice;
  } {
    const customer = this.state.customers.find((c) => c.tgId === userId);
    if (!customer) return { ok: false, error: 'Customer profile not found.' };

    const voucher = this.state.menu.vouchers.find((v) => v.id === voucherId && v.active);
    if (!voucher) return { ok: false, error: 'Selected voucher is unavailable.' };

    if (this.computeAvailability(voucher.id) === 'out_of_stock') {
      return { ok: false, error: 'This voucher is currently out of stock.' };
    }

    const network = this.state.networks.find((n) => n.id === networkId && n.enabled);
    if (!network) return { ok: false, error: 'Selected crypto network is unavailable.' };

    // Expire stale pending invoices first
    const now = Date.now();
    for (const inv of this.state.invoices) {
      if (inv.status === 'pending' && new Date(inv.expiresAt).getTime() <= now) {
        inv.status = 'expired';
      }
    }

    // Prevent cart-locking / enumeration abuse
    const activePending = this.state.invoices.filter(
      (inv) => inv.userId === userId && inv.status === 'pending'
    );
    if (activePending.length >= this.state.security.maxActiveInvoicesPerUser) {
      this.emitAlert({
        category: 'security',
        severity: 'warning',
        userId: customer.tgId,
        username: customer.username,
        action: 'INVOICE_CAP_BLOCKED',
        summary: `@${customer.username} hit active invoice limit (${this.state.security.maxActiveInvoicesPerUser})`,
        detail: 'Blocked additional invoice creation to prevent inventory locking.',
      });
      return {
        ok: false,
        error: `You already have ${activePending.length} pending invoices. Complete or cancel an invoice before opening another.`,
      };
    }

    // Compute exact dust-fingerprinted crypto amount so every invoice is uniquely identifiable on-chain
    const baseCrypto = voucher.priceUsd / network.usdRate;
    const dustUnits = (crypto.randomInt(101, 989) / 1_000_000);
    const expectedAmountCrypto = Number((baseCrypto + dustUnits).toFixed(6));
    const expectedAmountFormatted = `${expectedAmountCrypto.toFixed(6)} ${network.symbol}`;

    const invoice: CryptoInvoice = {
      id: `INV-${crypto.randomInt(100000, 999999)}`,
      userId,
      voucherId: voucher.id,
      voucherTitle: voucher.title,
      priceUsd: voucher.priceUsd,
      network: network.id,
      symbol: network.symbol,
      depositAddress: network.depositAddress,
      expectedAmountCrypto,
      expectedAmountFormatted,
      minConfirmations: network.minConfirmations,
      status: 'pending',
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 15 * 60_000).toISOString(),
    };

    this.state.invoices.unshift(invoice);
    customer.lastActiveAt = new Date(now).toISOString();
    customer.interactionCount += 1;
    this.save();

    this.emitAlert({
      category: 'interaction',
      severity: 'info',
      userId: customer.tgId,
      username: customer.username,
      action: 'INVOICE_CREATED',
      summary: `@${customer.username} created invoice ${invoice.id} for ${voucher.title}`,
      detail: `Expecting exact transfer of ${expectedAmountFormatted} to ${network.label}.`,
    });

    return { ok: true, invoice };
  }

  cancelPendingInvoice(userId: string, invoiceId: string): boolean {
    const inv = this.state.invoices.find(
      (i) => i.id === invoiceId && i.userId === userId && i.status === 'pending'
    );
    if (!inv) return false;
    inv.status = 'expired';
    this.save();
    return true;
  }

  getLatestPendingInvoice(userId: string): CryptoInvoice | null {
    const now = Date.now();
    return (
      this.state.invoices.find(
        (i) => i.userId === userId && i.status === 'pending' && new Date(i.expiresAt).getTime() > now
      ) || null
    );
  }

  /**
   * Direct Public Blockchain Verification (Zero Crypto Gateway Required):
   * Queries public explorers/RPCs directly against the Superadmin's configured wallet address,
   * then routes verified on-chain truth through the 7-gate atomic payment verifier.
   */
  async verifyOnChainDirect(
    invoiceId: string,
    txHash: string,
    callerUserId?: string
  ): Promise<PaymentVerificationResult & { explorerName?: string }> {
    const invoice = this.state.invoices.find((i) => i.id === invoiceId);
    if (!invoice) {
      return {
        ok: false,
        status: 'rejected',
        failureCode: 'NOT_FOUND',
        message: 'Invoice ID not found.',
      };
    }
    if (callerUserId && invoice.userId !== callerUserId) {
      return {
        ok: false,
        status: 'rejected',
        failureCode: 'NOT_FOUND',
        message: 'Invoice does not belong to this Telegram account.',
      };
    }

    const cleanHash = txHash.trim();
    if (!validateTxHashFormat(invoice.network, cleanHash)) {
      return this.verifyPayment(
        {
          invoiceId,
          txHash: cleanHash,
          sentAmountCrypto: 0,
          recipientAddress: '',
          confirmations: 0,
          settlementSignature: '',
        },
        callerUserId
      );
    }

    if (this.state.usedTxHashes.includes(cleanHash.toLowerCase())) {
      return this.verifyPayment(
        {
          invoiceId,
          txHash: cleanHash,
          sentAmountCrypto: invoice.expectedAmountCrypto,
          recipientAddress: invoice.depositAddress,
          confirmations: invoice.minConfirmations,
          settlementSignature: '',
        },
        callerUserId
      );
    }

    const lookup = await verifyOnChainTransaction(invoice, cleanHash);
    if (!lookup.found) {
      const customer = this.state.customers.find((c) => c.tgId === invoice.userId);
      if (customer) {
        customer.riskScore += 10;
        if (customer.riskScore >= 40) customer.flagged = true;
      }
      this.save();
      this.emitAlert({
        category: 'security',
        severity: 'warning',
        userId: invoice.userId,
        username: customer?.username || invoice.userId,
        action: 'ONCHAIN_TX_NOT_FOUND',
        summary: `Unverified tx hash checked on ${invoice.id} by @${customer?.username || invoice.userId}`,
        detail: lookup.error || `Transaction not found on ${lookup.explorerName}.`,
      });
      return {
        ok: false,
        status: invoice.status,
        failureCode: 'INVALID_TX_FORMAT',
        explorerName: lookup.explorerName,
        message:
          lookup.error ||
          `Transaction not found on ${lookup.explorerName}. Confirm it has been broadcast and try again.`,
      };
    }

    const verifiedRecipient = lookup.recipientMatched
      ? invoice.depositAddress
      : lookup.recipientAddress || 'mismatch';
    const verifiedConfirmations = lookup.confirmed ? lookup.confirmations : 0;

    // Sign strictly on the server using verified live blockchain lookup results
    const serverSig = signPaymentSettlement(
      invoice.id,
      cleanHash,
      lookup.receivedAmountCrypto,
      verifiedRecipient,
      verifiedConfirmations
    );

    const result = this.verifyPayment(
      {
        invoiceId: invoice.id,
        txHash: cleanHash,
        sentAmountCrypto: lookup.receivedAmountCrypto,
        recipientAddress: verifiedRecipient,
        confirmations: verifiedConfirmations,
        settlementSignature: serverSig,
      },
      callerUserId
    );

    return {
      ...result,
      explorerName: lookup.explorerName,
    };
  }

  /**
   * Generates a valid signed settlement payload strictly for sandbox/verification testing
   * so users can test end-to-end confirmed on-chain delivery without disabling real HMAC checks.
   */
  buildSignedDemoSettlement(invoiceId: string): PaymentVerificationPayload | null {
    const invoice = this.state.invoices.find((i) => i.id === invoiceId && i.status === 'pending');
    if (!invoice) return null;

    let txHash: string;
    if (invoice.network === 'ETH') {
      txHash = `0x${crypto.randomBytes(32).toString('hex')}`;
    } else if (invoice.network === 'SOL') {
      const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
      txHash = Array.from({ length: 86 }, () => alphabet[crypto.randomInt(0, alphabet.length)]).join('');
    } else {
      txHash = crypto.randomBytes(32).toString('hex');
    }

    const confirmations = invoice.minConfirmations + 3;
    const sig = signPaymentSettlement(
      invoice.id,
      txHash,
      invoice.expectedAmountCrypto,
      invoice.depositAddress,
      confirmations
    );

    return {
      invoiceId: invoice.id,
      txHash,
      sentAmountCrypto: invoice.expectedAmountCrypto,
      recipientAddress: invoice.depositAddress,
      confirmations,
      settlementSignature: sig,
    };
  }

  /**
   * 7-Gate Anti-Fake-Payment Verifier + Atomic Unique Code Dispenser
   */
  verifyPayment(
    payload: PaymentVerificationPayload,
    callerUserId?: string,
    secretOverride?: string
  ): PaymentVerificationResult {
    const invoice = this.state.invoices.find((i) => i.id === payload.invoiceId);
    if (!invoice) {
      return {
        ok: false,
        status: 'rejected',
        failureCode: 'NOT_FOUND',
        message: 'Invoice ID not found.',
      };
    }

    if (callerUserId && invoice.userId !== callerUserId) {
      return {
        ok: false,
        status: 'rejected',
        failureCode: 'NOT_FOUND',
        message: 'Invoice does not belong to this Telegram account.',
      };
    }

    const customer = this.state.customers.find((c) => c.tgId === invoice.userId);
    const username = customer?.username || invoice.userId;

    const failPayment = (
      failureCode: NonNullable<PaymentVerificationResult['failureCode']>,
      reason: string,
      bumpRisk = 20
    ): PaymentVerificationResult => {
      invoice.rejectionReason = reason;
      if (customer) {
        customer.riskScore += bumpRisk;
        if (customer.riskScore >= 40) customer.flagged = true;
      }
      this.save();
      this.emitAlert({
        category: 'security',
        severity: 'critical',
        userId: invoice.userId,
        username,
        action: `FAKE_PAYMENT_${failureCode}`,
        summary: `Blocked invalid payment on ${invoice.id} by @${username}`,
        detail: `${reason} (tx: ${payload.txHash ? payload.txHash.slice(0, 18) + '…' : 'empty'})`,
      });
      return {
        ok: false,
        status: invoice.status,
        failureCode,
        message: reason,
      };
    };

    // Gate 1: Already settled or expired
    if (invoice.status === 'confirmed') {
      return {
        ok: false,
        status: 'confirmed',
        failureCode: 'ALREADY_SETTLED',
        message: 'This invoice has already been fulfilled and cannot be redeemed twice.',
      };
    }
    if (invoice.status === 'expired' || new Date(invoice.expiresAt).getTime() <= Date.now()) {
      invoice.status = 'expired';
      this.save();
      return failPayment('INVOICE_EXPIRED', 'Invoice expired before payment confirmation.', 5);
    }

    // Gate 2: Chain-specific Tx Hash syntax validation
    const cleanHash = (payload.txHash || '').trim();
    if (!validateTxHashFormat(invoice.network, cleanHash)) {
      return failPayment(
        'INVALID_TX_FORMAT',
        `Malformed transaction hash for ${invoice.network}. No on-chain match possible.`
      );
    }

    // Gate 3: Global Replay-Attack Detection
    const normalizedHash = cleanHash.toLowerCase();
    if (this.state.usedTxHashes.includes(normalizedHash)) {
      return failPayment(
        'REPLAY_TX_DETECTED',
        'Transaction hash replay detected — this transaction was already used for another order.',
        35
      );
    }

    // Gate 4: Recipient Address Verification
    if ((payload.recipientAddress || '').trim() !== invoice.depositAddress) {
      return failPayment(
        'WRONG_RECIPIENT',
        'Destination wallet mismatch — funds were not sent to the assigned VaultDrop deposit address.',
        30
      );
    }

    // Gate 5: Exact Dust-Fingerprinted Amount Verification
    const epsilon = 0.0000005;
    if (
      typeof payload.sentAmountCrypto !== 'number' ||
      !Number.isFinite(payload.sentAmountCrypto) ||
      payload.sentAmountCrypto + epsilon < invoice.expectedAmountCrypto
    ) {
      return failPayment(
        'UNDERPAYMENT',
        `Underpayment detected: received ${Number(payload.sentAmountCrypto || 0).toFixed(6)} ${invoice.symbol}, required exact ${invoice.expectedAmountFormatted}.`,
        25
      );
    }

    // Gate 6: Chain Confirmation Threshold
    if (
      typeof payload.confirmations !== 'number' ||
      payload.confirmations < invoice.minConfirmations
    ) {
      return failPayment(
        'INSUFFICIENT_CONFIRMATIONS',
        `Awaiting finality: ${payload.confirmations ?? 0}/${invoice.minConfirmations} confirmations on ${invoice.network}.`,
        5
      );
    }

    // Gate 7: Cryptographic Webhook / On-Chain Oracle Proof Verification
    if (this.state.security.requireSignedWebhookProof) {
      const sigValid = verifyPaymentSettlementSignature(
        invoice.id,
        cleanHash,
        payload.sentAmountCrypto,
        payload.recipientAddress,
        payload.confirmations,
        payload.settlementSignature,
        secretOverride
      );
      if (!sigValid) {
        return failPayment(
          'INVALID_SIGNATURE',
          'Cryptographic payment proof failed HMAC-SHA256 verification. Unverified or forged claim rejected.',
          35
        );
      }
    }

    // Atomic Single-Use Code Claim
    const availableStock = this.state.stockCodes.find(
      (s) => s.voucherId === invoice.voucherId && s.status === 'available'
    );
    if (!availableStock) {
      return failPayment(
        'OUT_OF_STOCK',
        'Payment verified, but stock was exhausted concurrently. Superadmin alerted for manual credit.',
        0
      );
    }

    const voucher = this.state.menu.vouchers.find((v) => v.id === invoice.voucherId);
    const nowIso = new Date().toISOString();
    const orderId = `ORD-${crypto.randomInt(100000, 999999)}`;

    // Mutate state atomically
    availableStock.status = 'delivered';
    availableStock.deliveredAt = nowIso;
    availableStock.deliveredToUserId = invoice.userId;
    availableStock.orderId = orderId;

    invoice.status = 'confirmed';
    invoice.verifiedAt = nowIso;
    invoice.txHash = cleanHash;
    invoice.orderId = orderId;
    invoice.rejectionReason = undefined;

    this.state.usedTxHashes.push(normalizedHash);

    const order: PurchaseOrder = {
      id: orderId,
      invoiceId: invoice.id,
      userId: invoice.userId,
      username,
      voucherId: invoice.voucherId,
      voucherTitle: invoice.voucherTitle,
      denominationLabel: voucher?.denominationLabel || `$${invoice.priceUsd} USD`,
      priceUsd: invoice.priceUsd,
      network: invoice.network,
      paidAmountFormatted: `${payload.sentAmountCrypto.toFixed(6)} ${invoice.symbol}`,
      txHash: cleanHash,
      deliveredCode: availableStock.code,
      deliveredAt: nowIso,
    };

    this.state.orders.unshift(order);

    if (customer) {
      customer.totalSpentUsd = Number((customer.totalSpentUsd + order.priceUsd).toFixed(2));
      customer.orderCount += 1;
      customer.lastActiveAt = nowIso;
    }

    this.save();

    this.emitAlert({
      category: 'purchase',
      severity: 'success',
      userId: invoice.userId,
      username,
      action: 'PAYMENT_CONFIRMED',
      summary: `@${username} paid ${order.paidAmountFormatted} for ${order.voucherTitle}`,
      detail: `Order ${order.id} confirmed (${payload.confirmations} confs). Unique code ${maskGiftCode(order.deliveredCode)} delivered instantly.`,
    });

    return {
      ok: true,
      status: 'confirmed',
      message: 'Payment confirmed on-chain. Your unique gift voucher code is ready.',
      order,
    };
  }

  // =========================================================================
  // Admin Menu Customization (Admin + Superadmin Allowed; Stock Still Hidden)
  // =========================================================================

  updateMenuConfig(
    role: UserRole,
    patch: Partial<
      Pick<
        BotMenuConfig,
        | 'botName'
        | 'botHandle'
        | 'welcomeTitle'
        | 'welcomeSubtitle'
        | 'heroBannerUrl'
        | 'gridColumns'
        | 'supportGreeting'
        | 'showFeaturedStrip'
      >
    >
  ): PublicMenuConfig {
    if (role !== 'admin' && role !== 'superadmin') {
      throw new Error('FORBIDDEN_ADMIN_ONLY');
    }
    if (typeof patch.botName === 'string' && patch.botName.trim()) {
      this.state.menu.botName = patch.botName.trim().slice(0, 60);
    }
    if (typeof patch.botHandle === 'string' && patch.botHandle.trim()) {
      this.state.menu.botHandle = patch.botHandle.trim().slice(0, 48);
    }
    if (typeof patch.welcomeTitle === 'string' && patch.welcomeTitle.trim()) {
      this.state.menu.welcomeTitle = patch.welcomeTitle.trim().slice(0, 80);
    }
    if (typeof patch.welcomeSubtitle === 'string' && patch.welcomeSubtitle.trim()) {
      this.state.menu.welcomeSubtitle = patch.welcomeSubtitle.trim().slice(0, 220);
    }
    if (typeof patch.heroBannerUrl === 'string' && isValidArtworkUrl(patch.heroBannerUrl)) {
      this.state.menu.heroBannerUrl = patch.heroBannerUrl.trim();
    }
    if (patch.gridColumns === 1 || patch.gridColumns === 2) {
      this.state.menu.gridColumns = patch.gridColumns;
    }
    if (typeof patch.supportGreeting === 'string' && patch.supportGreeting.trim()) {
      this.state.menu.supportGreeting = patch.supportGreeting.trim().slice(0, 200);
    }
    if (typeof patch.showFeaturedStrip === 'boolean') {
      this.state.menu.showFeaturedStrip = patch.showFeaturedStrip;
    }

    this.save();
    this.emitAlert({
      category: 'system',
      severity: 'info',
      userId: role,
      username: role,
      action: 'MENU_UPDATED',
      summary: `${role === 'superadmin' ? 'Superadmin' : 'Admin'} updated bot menu presentation`,
    });
    return this.getPublicMenu(true);
  }

  upsertCategory(role: UserRole, category: MenuCategory): PublicMenuConfig {
    if (role !== 'admin' && role !== 'superadmin') {
      throw new Error('FORBIDDEN_ADMIN_ONLY');
    }
    const cleanId = category.id?.trim() || `cat_${crypto.randomBytes(3).toString('hex')}`;
    const existingIdx = this.state.menu.categories.findIndex((c) => c.id === cleanId);
    const cleanArtwork =
      typeof category.artworkUrl === 'string' && isValidArtworkUrl(category.artworkUrl)
        ? category.artworkUrl.trim()
        : undefined;
    const record: MenuCategory = {
      id: cleanId,
      label: category.label.trim().slice(0, 40),
      description: category.description.trim().slice(0, 140),
      ...(cleanArtwork ? { artworkUrl: cleanArtwork } : {}),
      sortOrder: Number.isFinite(category.sortOrder)
        ? category.sortOrder
        : this.state.menu.categories.length + 1,
      visible: Boolean(category.visible),
    };
    if (existingIdx >= 0) {
      this.state.menu.categories[existingIdx] = record;
    } else {
      this.state.menu.categories.push(record);
    }
    this.save();
    this.emitAlert({
      category: 'system',
      severity: 'info',
      userId: role,
      username: role,
      action: 'CATEGORY_SAVED',
      summary: `${role === 'superadmin' ? 'Superadmin' : 'Admin'} saved category "${record.label}"`,
    });
    return this.getPublicMenu(true);
  }

  deleteCategory(
    role: UserRole,
    categoryId: string
  ): { ok: true; menu: PublicMenuConfig } | { ok: false; error: string } {
    if (role !== 'admin' && role !== 'superadmin') {
      throw new Error('FORBIDDEN_ADMIN_ONLY');
    }
    const target = this.state.menu.categories.find((c) => c.id === categoryId);
    if (!target) {
      return { ok: false, error: 'Category not found.' };
    }
    if (this.state.menu.categories.length <= 1) {
      return { ok: false, error: 'At least one catalog category must remain.' };
    }
    this.state.menu.categories = this.state.menu.categories.filter((c) => c.id !== categoryId);
    const fallbackCategoryId = this.state.menu.categories[0].id;
    for (const v of this.state.menu.vouchers) {
      if (v.categoryId === categoryId) {
        v.categoryId = fallbackCategoryId;
      }
    }
    this.save();
    this.emitAlert({
      category: 'system',
      severity: 'info',
      userId: role,
      username: role,
      action: 'CATEGORY_DELETED',
      summary: `${role === 'superadmin' ? 'Superadmin' : 'Admin'} removed category "${target.label}"`,
    });
    return { ok: true, menu: this.getPublicMenu(true) };
  }

  upsertVoucher(role: UserRole, voucher: VoucherItem): PublicMenuConfig {
    if (role !== 'admin' && role !== 'superadmin') {
      throw new Error('FORBIDDEN_ADMIN_ONLY');
    }
    const cleanId = voucher.id?.trim() || `vch_${crypto.randomBytes(3).toString('hex')}`;
    const existingIdx = this.state.menu.vouchers.findIndex((v) => v.id === cleanId);
    const validArt = isValidArtworkUrl(voucher.artworkUrl)
      ? voucher.artworkUrl.trim()
      : ARTWORK_GAMING;
    const record: VoucherItem = {
      id: cleanId,
      categoryId: voucher.categoryId,
      title: voucher.title.trim().slice(0, 64),
      subtitle: voucher.subtitle.trim().slice(0, 80),
      description: voucher.description.trim().slice(0, 240),
      priceUsd: Math.max(1, Number(voucher.priceUsd) || 10),
      denominationLabel: voucher.denominationLabel.trim().slice(0, 32),
      regionLabel: voucher.regionLabel.trim().slice(0, 32) || 'Global',
      artworkUrl: validArt,
      featured: Boolean(voucher.featured),
      active: Boolean(voucher.active),
      sortOrder: Number.isFinite(voucher.sortOrder)
        ? voucher.sortOrder
        : this.state.menu.vouchers.length + 1,
    };
    if (existingIdx >= 0) {
      this.state.menu.vouchers[existingIdx] = record;
    } else {
      this.state.menu.vouchers.push(record);
    }
    this.save();
    this.emitAlert({
      category: 'system',
      severity: 'info',
      userId: role,
      username: role,
      action: 'VOUCHER_SAVED',
      summary: `${role === 'superadmin' ? 'Superadmin' : 'Admin'} saved menu item "${record.title}" ($${record.priceUsd})`,
    });
    return this.getPublicMenu(true);
  }

  deleteVoucher(role: UserRole, voucherId: string): PublicMenuConfig {
    if (role !== 'admin' && role !== 'superadmin') {
      throw new Error('FORBIDDEN_ADMIN_ONLY');
    }
    this.state.menu.vouchers = this.state.menu.vouchers.filter((v) => v.id !== voucherId);
    this.save();
    return this.getPublicMenu(true);
  }

  // =========================================================================
  // Admin + Superadmin Read Views (Zero Unredeemed Stock Exposure)
  // =========================================================================

  getAdminDashboardData(role: UserRole): {
    customers: TelegramCustomer[];
    orders: AdminOrderView[];
    alerts: AdminAlertEvent[];
    stats: {
      totalUsers: number;
      totalOrders: number;
      totalRevenueUsd: number;
      securityBlocks: number;
    };
  } {
    if (role !== 'admin' && role !== 'superadmin') {
      throw new Error('FORBIDDEN_ADMIN_ONLY');
    }
    const orders: AdminOrderView[] = this.state.orders.map(({ deliveredCode, ...rest }) => ({
      ...rest,
      maskedCode: maskGiftCode(deliveredCode),
    }));
    const totalRevenueUsd = Number(
      this.state.orders.reduce((sum, o) => sum + o.priceUsd, 0).toFixed(2)
    );
    const securityBlocks = this.state.alerts.filter((a) => a.category === 'security').length;
    return {
      customers: this.state.customers,
      orders,
      alerts: this.state.alerts,
      stats: {
        totalUsers: this.state.customers.length,
        totalOrders: this.state.orders.length,
        totalRevenueUsd,
        securityBlocks,
      },
    };
  }

  getAlerts(role: UserRole): AdminAlertEvent[] {
    if (role !== 'admin' && role !== 'superadmin') {
      throw new Error('FORBIDDEN_ADMIN_ONLY');
    }
    return this.state.alerts;
  }

  // =========================================================================
  // SUPERADMIN-ONLY STOCK VAULT (Strictly 403 for Admin & Customer)
  // =========================================================================

  getSuperadminStockOverview(role: UserRole): {
    summaries: StockSkuSummary[];
    codes: MaskedStockCodeRecord[];
  } {
    if (role !== 'superadmin') {
      throw new Error('FORBIDDEN_SUPERADMIN_ONLY');
    }
    const summaries: StockSkuSummary[] = this.state.menu.vouchers.map((v) => {
      const items = this.state.stockCodes.filter((s) => s.voucherId === v.id);
      const availableCount = items.filter((s) => s.status === 'available').length;
      const deliveredCount = items.filter((s) => s.status === 'delivered').length;
      const revokedCount = items.filter((s) => s.status === 'revoked').length;
      return {
        voucherId: v.id,
        voucherTitle: v.title,
        priceUsd: v.priceUsd,
        availableCount,
        deliveredCount,
        revokedCount,
        availability: this.computeAvailability(v.id),
      };
    });

    const codes: MaskedStockCodeRecord[] = this.state.stockCodes.map((s) => ({
      id: s.id,
      voucherId: s.voucherId,
      maskedCode: maskGiftCode(s.code),
      status: s.status,
      addedAt: s.addedAt,
      addedBy: s.addedBy,
      deliveredAt: s.deliveredAt,
      deliveredToUserId: s.deliveredToUserId,
      orderId: s.orderId,
    }));

    return { summaries, codes };
  }

  addStockCodes(
    role: UserRole,
    voucherId: string,
    rawCodes: string[]
  ): { added: number; duplicatesSkipped: number; invalidSkipped: number } {
    if (role !== 'superadmin') {
      throw new Error('FORBIDDEN_SUPERADMIN_ONLY');
    }
    const voucher = this.state.menu.vouchers.find((v) => v.id === voucherId);
    if (!voucher) {
      throw new Error('VOUCHER_NOT_FOUND');
    }

    const existingSet = new Set(this.state.stockCodes.map((s) => s.code.trim().toUpperCase()));
    let added = 0;
    let duplicatesSkipped = 0;
    let invalidSkipped = 0;
    const nowIso = new Date().toISOString();

    for (const raw of rawCodes) {
      const clean = raw.trim().toUpperCase();
      if (clean.length < 8 || clean.length > 64) {
        invalidSkipped += 1;
        continue;
      }
      if (existingSet.has(clean)) {
        duplicatesSkipped += 1;
        continue;
      }
      existingSet.add(clean);
      this.state.stockCodes.unshift({
        id: `stk_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        voucherId,
        code: clean,
        status: 'available',
        addedAt: nowIso,
        addedBy: 'superadmin',
      });
      added += 1;
    }

    if (added > 0) {
      this.save();
      this.emitAlert({
        category: 'system',
        severity: 'info',
        userId: 'superadmin',
        username: 'superadmin',
        action: 'STOCK_ADDED',
        summary: `Superadmin added ${added} unique code(s) to ${voucher.title}`,
        detail:
          duplicatesSkipped > 0
            ? `${duplicatesSkipped} duplicate(s) automatically skipped.`
            : 'Vault inventory updated securely.',
      });
    }

    return { added, duplicatesSkipped, invalidSkipped };
  }

  revealSingleStockCode(role: UserRole, stockId: string): { id: string; code: string } | null {
    if (role !== 'superadmin') {
      throw new Error('FORBIDDEN_SUPERADMIN_ONLY');
    }
    const record = this.state.stockCodes.find((s) => s.id === stockId);
    if (!record) return null;
    this.emitAlert({
      category: 'security',
      severity: 'info',
      userId: 'superadmin',
      username: 'superadmin',
      action: 'STOCK_SINGLE_REVEAL',
      summary: `Superadmin inspected single vault code ${record.id}`,
      detail: 'Audited single-record view (bulk export remains disabled).',
    });
    return { id: record.id, code: record.code };
  }

  revokeStockCode(role: UserRole, stockId: string): boolean {
    if (role !== 'superadmin') {
      throw new Error('FORBIDDEN_SUPERADMIN_ONLY');
    }
    const record = this.state.stockCodes.find((s) => s.id === stockId);
    if (!record || record.status !== 'available') return false;
    record.status = 'revoked';
    record.revokedAt = new Date().toISOString();
    this.save();
    this.emitAlert({
      category: 'system',
      severity: 'warning',
      userId: 'superadmin',
      username: 'superadmin',
      action: 'STOCK_REVOKED',
      summary: `Superadmin revoked unused code ${record.id}`,
    });
    return true;
  }

  updateCryptoNetwork(
    role: UserRole,
    networkId: CryptoNetworkId,
    patch: Partial<Pick<CryptoNetworkConfig, 'depositAddress' | 'minConfirmations' | 'enabled'>>
  ): CryptoNetworkConfig[] {
    if (role !== 'superadmin') {
      throw new Error('FORBIDDEN_SUPERADMIN_ONLY');
    }
    const network = this.state.networks.find((n) => n.id === networkId);
    if (!network) throw new Error('NETWORK_NOT_FOUND');
    if (typeof patch.depositAddress === 'string' && patch.depositAddress.trim().length >= 16) {
      network.depositAddress = patch.depositAddress.trim();
    }
    if (typeof patch.minConfirmations === 'number' && patch.minConfirmations >= 1) {
      network.minConfirmations = Math.min(100, Math.floor(patch.minConfirmations));
    }
    if (typeof patch.enabled === 'boolean') {
      network.enabled = patch.enabled;
    }
    this.save();
    return this.state.networks;
  }

  getSecuritySettings(role: UserRole): SecuritySettings {
    if (role !== 'superadmin') {
      throw new Error('FORBIDDEN_SUPERADMIN_ONLY');
    }
    return this.state.security;
  }

  updateSecuritySettings(role: UserRole, patch: Partial<SecuritySettings>): SecuritySettings {
    if (role !== 'superadmin') {
      throw new Error('FORBIDDEN_SUPERADMIN_ONLY');
    }
    if (typeof patch.maxActiveInvoicesPerUser === 'number') {
      this.state.security.maxActiveInvoicesPerUser = Math.max(
        1,
        Math.min(10, Math.floor(patch.maxActiveInvoicesPerUser))
      );
    }
    if (typeof patch.rateLimitMaxActionsPerMinute === 'number') {
      this.state.security.rateLimitMaxActionsPerMinute = Math.max(
        5,
        Math.min(120, Math.floor(patch.rateLimitMaxActionsPerMinute))
      );
    }
    if (typeof patch.antiDumpProtectionEnabled === 'boolean') {
      this.state.security.antiDumpProtectionEnabled = patch.antiDumpProtectionEnabled;
    }
    if (typeof patch.requireSignedWebhookProof === 'boolean') {
      this.state.security.requireSignedWebhookProof = patch.requireSignedWebhookProof;
    }
    if (typeof patch.telegramAlertsEnabled === 'boolean') {
      this.state.security.telegramAlertsEnabled = patch.telegramAlertsEnabled;
    }
    if (Array.isArray(patch.adminChatIds)) {
      this.state.security.adminChatIds = patch.adminChatIds.map((s) => s.trim()).filter(Boolean);
    }
    if (Array.isArray(patch.superadminChatIds)) {
      this.state.security.superadminChatIds = patch.superadminChatIds
        .map((s) => s.trim())
        .filter(Boolean);
    }
    this.save();
    return this.state.security;
  }

  /** Internal helper for AI support output sanitizer — never exposed to API */
  getAllRawCodesForSanitizer(): string[] {
    return this.state.stockCodes.map((s) => s.code);
  }
}
