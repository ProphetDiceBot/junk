import type {
  AdminAlertEvent,
  AdminOrderView,
  AuthStatusResponse,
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
  SecuritySettings,
  StockSkuSummary,
  TelegramCustomer,
  VoucherItem,
} from '../../shared/types';

export interface TelegramStatusInfo {
  configured: boolean;
  mode: 'polling' | 'webhook' | 'disconnected';
  botUsername: string | null;
  botFirstName: string | null;
  webhookUrl: string | null;
  lastError: string | null;
  miniAppUrl: string | null;
}

export interface BotBootstrapData {
  menu: PublicMenuConfig;
  networks: CryptoNetworkConfig[];
  demoCustomers: Array<
    Pick<TelegramCustomer, 'tgId' | 'username' | 'displayName' | 'orderCount' | 'totalSpentUsd'>
  >;
  telegramConfigured: boolean;
  telegramStatus?: TelegramStatusInfo;
}

export interface CustomerProfileData {
  customer: TelegramCustomer;
  orders: CustomerOrderView[];
  pendingInvoices: CryptoInvoice[];
}

export interface AdminOverviewData {
  customers: TelegramCustomer[];
  orders: AdminOrderView[];
  alerts: AdminAlertEvent[];
  menu: PublicMenuConfig;
  stats: {
    totalUsers: number;
    totalOrders: number;
    totalRevenueUsd: number;
    securityBlocks: number;
  };
}

export interface SuperadminStockData {
  summaries: StockSkuSummary[];
  codes: MaskedStockCodeRecord[];
}

export interface SuperadminSettingsData {
  networks: CryptoNetworkConfig[];
  security: SecuritySettings;
  telegramConfigured: boolean;
  telegramStatus?: TelegramStatusInfo;
  webhookPath: string;
}

export class ApiError extends Error {
  status: number;
  data: Record<string, unknown>;

  constructor(status: number, message: string, data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

async function requestJson<T>(
  url: string,
  options: {
    method?: string;
    body?: unknown;
    token?: string | null;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }
  const res = await fetch(url, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const msg =
      typeof data.error === 'string'
        ? data.error
        : typeof data.message === 'string'
          ? data.message
          : `Request failed (${res.status})`;
    throw new ApiError(res.status, msg, data);
  }
  return data as T;
}

export const api = {
  getAuthStatus: (token?: string | null) =>
    requestJson<AuthStatusResponse>('/api/auth/status', { token }),

  claimCredentials: (payload: {
    adminPasscode: string;
    superadminPasscode: string;
    signInAs: 'admin' | 'superadmin';
  }) =>
    requestJson<{
      ok: boolean;
      token: string;
      session: { authenticated: true; role: 'admin' | 'superadmin'; label: string };
    }>('/api/auth/claim', { method: 'POST', body: payload }),

  loginOperator: (payload: { role: 'admin' | 'superadmin'; passcode: string }) =>
    requestJson<{
      ok: boolean;
      token: string;
      session: { authenticated: true; role: 'admin' | 'superadmin'; label: string };
    }>('/api/auth/login', { method: 'POST', body: payload }),

  getBotBootstrap: () => requestJson<BotBootstrapData>('/api/bot/bootstrap'),

  startBotSession: (payload: { tgId: string; username: string; displayName: string }) =>
    requestJson<{
      profile: CustomerProfileData;
      demoCustomers: BotBootstrapData['demoCustomers'];
    }>('/api/bot/session', { method: 'POST', body: payload }),

  getCustomerProfile: (userId: string) =>
    requestJson<CustomerProfileData>(`/api/bot/profile/${encodeURIComponent(userId)}`),

  recordInteraction: (payload: {
    userId: string;
    action: string;
    summary: string;
    detail?: string;
  }) => requestJson<{ ok: boolean }>('/api/bot/interact', { method: 'POST', body: payload }),

  createInvoice: (payload: { userId: string; voucherId: string; network: CryptoNetworkId }) =>
    requestJson<{ ok: boolean; invoice: CryptoInvoice }>('/api/bot/invoices', {
      method: 'POST',
      body: payload,
    }),

  cancelInvoice: (invoiceId: string, userId: string) =>
    requestJson<{ ok: boolean }>(`/api/bot/invoices/${encodeURIComponent(invoiceId)}/cancel`, {
      method: 'POST',
      body: { userId },
    }),

  buildDemoSettlement: (invoiceId: string) =>
    requestJson<{ ok: boolean; settlement: PaymentVerificationPayload }>(
      `/api/bot/invoices/${encodeURIComponent(invoiceId)}/demo-settlement`,
      { method: 'POST' }
    ),

  verifyPayment: (userId: string, payload: PaymentVerificationPayload) =>
    requestJson<PaymentVerificationResult>('/api/bot/payments/verify', {
      method: 'POST',
      body: { userId, payload },
    }),

  verifyOnChainTx: (userId: string, invoiceId: string, txHash: string) =>
    requestJson<PaymentVerificationResult & { explorerName?: string }>(
      '/api/bot/payments/verify-onchain',
      {
        method: 'POST',
        body: { userId, invoiceId, txHash },
      }
    ),

  sendSupportMessage: (payload: {
    userId: string;
    message: string;
    history: Array<{ role: 'user' | 'assistant'; text: string }>;
  }) =>
    requestJson<{
      ok: boolean;
      reply?: string;
      blockedBySecurity?: boolean;
      securityReason?: string;
      error?: string;
    }>('/api/bot/support', { method: 'POST', body: payload }),

  // Admin + Superadmin endpoints
  getAdminOverview: (token: string) =>
    requestJson<AdminOverviewData>('/api/admin/overview', { token }),

  getAlerts: (token: string) =>
    requestJson<{ alerts: AdminAlertEvent[] }>('/api/admin/alerts', { token }),

  updateMenuConfig: (
    token: string,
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
  ) =>
    requestJson<{ ok: boolean; menu: PublicMenuConfig }>('/api/admin/menu/config', {
      method: 'PUT',
      token,
      body: patch,
    }),

  saveCategory: (token: string, category: MenuCategory) =>
    requestJson<{ ok: boolean; menu: PublicMenuConfig }>('/api/admin/menu/categories', {
      method: 'POST',
      token,
      body: category,
    }),

  deleteCategory: (token: string, categoryId: string) =>
    requestJson<{ ok: boolean; menu: PublicMenuConfig }>(
      `/api/admin/menu/categories/${encodeURIComponent(categoryId)}`,
      { method: 'DELETE', token }
    ),

  uploadBannerImage: (token: string, dataUrl: string) =>
    requestJson<{ ok: boolean; url: string; filename: string }>('/api/admin/media/upload', {
      method: 'POST',
      token,
      body: { dataUrl },
    }),

  saveVoucher: (token: string, voucher: VoucherItem) =>
    requestJson<{ ok: boolean; menu: PublicMenuConfig }>('/api/admin/menu/vouchers', {
      method: 'POST',
      token,
      body: voucher,
    }),

  deleteVoucher: (token: string, voucherId: string) =>
    requestJson<{ ok: boolean; menu: PublicMenuConfig }>(
      `/api/admin/menu/vouchers/${encodeURIComponent(voucherId)}`,
      { method: 'DELETE', token }
    ),

  // Superadmin-only endpoints
  getSuperadminStock: (token: string) =>
    requestJson<SuperadminStockData>('/api/superadmin/stock', { token }),

  importStockCodes: (token: string, voucherId: string, codes: string[]) =>
    requestJson<{
      ok: boolean;
      result: { added: number; duplicatesSkipped: number; invalidSkipped: number };
      vault: SuperadminStockData;
    }>('/api/superadmin/stock/import', {
      method: 'POST',
      token,
      body: { voucherId, codes },
    }),

  revealSingleStockCode: (token: string, stockId: string) =>
    requestJson<{ ok: boolean; id: string; code: string }>(
      `/api/superadmin/stock/${encodeURIComponent(stockId)}/reveal`,
      { method: 'POST', token }
    ),

  revokeStockCode: (token: string, stockId: string) =>
    requestJson<{ ok: boolean; vault: SuperadminStockData }>(
      `/api/superadmin/stock/${encodeURIComponent(stockId)}/revoke`,
      { method: 'POST', token }
    ),

  getSuperadminSettings: (token: string) =>
    requestJson<SuperadminSettingsData>('/api/superadmin/settings', { token }),

  updateCryptoNetwork: (
    token: string,
    networkId: CryptoNetworkId,
    patch: Partial<Pick<CryptoNetworkConfig, 'depositAddress' | 'minConfirmations' | 'enabled'>>
  ) =>
    requestJson<{ ok: boolean; networks: CryptoNetworkConfig[] }>(
      `/api/superadmin/networks/${encodeURIComponent(networkId)}`,
      { method: 'PUT', token, body: patch }
    ),

  updateSecuritySettings: (token: string, patch: Partial<SecuritySettings>) =>
    requestJson<{ ok: boolean; security: SecuritySettings }>('/api/superadmin/security', {
      method: 'PUT',
      token,
      body: patch,
    }),

  enableTelegramPolling: (token: string) =>
    requestJson<{ ok: boolean; message: string; telegramStatus?: TelegramStatusInfo }>(
      '/api/superadmin/telegram/enable-polling',
      {
        method: 'POST',
        token,
      }
    ),

  registerTelegramWebhook: (token: string) =>
    requestJson<{
      ok: boolean;
      webhookUrl?: string;
      message: string;
      telegramStatus?: TelegramStatusInfo;
    }>('/api/superadmin/telegram/register-webhook', {
      method: 'POST',
      token,
    }),
};
