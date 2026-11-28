export type UserRole = 'customer' | 'admin' | 'superadmin';

export type CryptoNetworkId = 'USDT_TRC20' | 'BTC' | 'ETH' | 'SOL' | 'LTC';

export type AvailabilityStatus = 'in_stock' | 'low_stock' | 'out_of_stock';

export interface CryptoNetworkConfig {
  id: CryptoNetworkId;
  label: string;
  symbol: string;
  networkName: string;
  depositAddress: string;
  usdRate: number;
  minConfirmations: number;
  enabled: boolean;
}

export interface MenuCategory {
  id: string;
  label: string;
  description: string;
  artworkUrl?: string;
  sortOrder: number;
  visible: boolean;
}

export interface VoucherItem {
  id: string;
  categoryId: string;
  title: string;
  subtitle: string;
  description: string;
  priceUsd: number;
  denominationLabel: string;
  regionLabel: string;
  artworkUrl: string;
  featured: boolean;
  active: boolean;
  sortOrder: number;
}

/** Public / Customer / Admin safe catalog projection — NEVER contains exact stock integer or raw codes */
export interface PublicVoucherItem extends VoucherItem {
  availability: AvailabilityStatus;
}

export interface BotMenuConfig {
  botName: string;
  botHandle: string;
  welcomeTitle: string;
  welcomeSubtitle: string;
  heroBannerUrl: string;
  gridColumns: 1 | 2;
  supportGreeting: string;
  showFeaturedStrip: boolean;
  categories: MenuCategory[];
  vouchers: VoucherItem[];
}

export interface PublicMenuConfig extends Omit<BotMenuConfig, 'vouchers'> {
  vouchers: PublicVoucherItem[];
}

export type StockCodeStatus = 'available' | 'delivered' | 'revoked';

/** Stored strictly server-side; only Superadmin may inspect masked/revealed views */
export interface StockCodeRecord {
  id: string;
  voucherId: string;
  code: string;
  status: StockCodeStatus;
  addedAt: string;
  addedBy: string;
  deliveredAt?: string;
  deliveredToUserId?: string;
  orderId?: string;
  revokedAt?: string;
}

export interface MaskedStockCodeRecord {
  id: string;
  voucherId: string;
  maskedCode: string;
  status: StockCodeStatus;
  addedAt: string;
  addedBy: string;
  deliveredAt?: string;
  deliveredToUserId?: string;
  orderId?: string;
}

export interface StockSkuSummary {
  voucherId: string;
  voucherTitle: string;
  priceUsd: number;
  availableCount: number;
  deliveredCount: number;
  revokedCount: number;
  availability: AvailabilityStatus;
}

export interface TelegramCustomer {
  tgId: string;
  username: string;
  displayName: string;
  joinedAt: string;
  lastActiveAt: string;
  totalSpentUsd: number;
  orderCount: number;
  interactionCount: number;
  riskScore: number;
  flagged: boolean;
}

export type InvoiceStatus = 'pending' | 'confirmed' | 'rejected' | 'expired';

export interface CryptoInvoice {
  id: string;
  userId: string;
  voucherId: string;
  voucherTitle: string;
  priceUsd: number;
  network: CryptoNetworkId;
  symbol: string;
  depositAddress: string;
  expectedAmountCrypto: number;
  expectedAmountFormatted: string;
  minConfirmations: number;
  status: InvoiceStatus;
  createdAt: string;
  expiresAt: string;
  verifiedAt?: string;
  txHash?: string;
  rejectionReason?: string;
  orderId?: string;
}

export interface PurchaseOrder {
  id: string;
  invoiceId: string;
  userId: string;
  username: string;
  voucherId: string;
  voucherTitle: string;
  denominationLabel: string;
  priceUsd: number;
  network: CryptoNetworkId;
  paidAmountFormatted: string;
  txHash: string;
  deliveredCode: string;
  deliveredAt: string;
}

export interface CustomerOrderView extends Omit<PurchaseOrder, 'deliveredCode'> {
  maskedCode: string;
  deliveredCode: string;
}

export interface AdminOrderView extends Omit<PurchaseOrder, 'deliveredCode'> {
  maskedCode: string;
}

export type AlertSeverity = 'info' | 'success' | 'warning' | 'critical';

export type AlertCategory =
  | 'interaction'
  | 'message'
  | 'purchase'
  | 'security'
  | 'system';

export interface AdminAlertEvent {
  id: string;
  timestamp: string;
  category: AlertCategory;
  severity: AlertSeverity;
  userId: string;
  username: string;
  action: string;
  summary: string;
  detail?: string;
  notifiedRoles: ('admin' | 'superadmin')[];
  forwardedToTelegram: boolean;
}

export interface SecuritySettings {
  maxActiveInvoicesPerUser: number;
  rateLimitMaxActionsPerMinute: number;
  antiDumpProtectionEnabled: boolean;
  requireSignedWebhookProof: boolean;
  telegramAlertsEnabled: boolean;
  adminChatIds: string[];
  superadminChatIds: string[];
}

export interface AuthStatusResponse {
  hasEnvAdminPasscode: boolean;
  hasEnvSuperadminPasscode: boolean;
  claimed: boolean;
  session: {
    authenticated: boolean;
    role: 'admin' | 'superadmin' | null;
    label?: string;
  };
}

export interface PaymentVerificationPayload {
  invoiceId: string;
  txHash: string;
  sentAmountCrypto: number;
  recipientAddress: string;
  confirmations: number;
  settlementSignature: string;
}

export interface PaymentVerificationResult {
  ok: boolean;
  status: InvoiceStatus;
  message: string;
  failureCode?:
    | 'INVALID_TX_FORMAT'
    | 'REPLAY_TX_DETECTED'
    | 'UNDERPAYMENT'
    | 'WRONG_RECIPIENT'
    | 'INSUFFICIENT_CONFIRMATIONS'
    | 'INVALID_SIGNATURE'
    | 'INVOICE_EXPIRED'
    | 'ALREADY_SETTLED'
    | 'OUT_OF_STOCK'
    | 'NOT_FOUND';
  order?: PurchaseOrder;
}

export interface BotInlineButton {
  id: string;
  label: string;
  sublabel?: string;
  action: string;
  payload?: string;
  variant?: 'default' | 'primary' | 'subtle' | 'danger';
  disabled?: boolean;
}

export interface BotChatMessage {
  id: string;
  sender: 'bot' | 'user' | 'system';
  timestamp: string;
  title?: string;
  body: string;
  bannerUrl?: string;
  codeBlock?: string;
  metaLine?: string;
  invoice?: CryptoInvoice;
  order?: PurchaseOrder;
  buttons?: BotInlineButton[][];
}
