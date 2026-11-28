import { pgTable, serial, text, integer, real, boolean, timestamp } from "drizzle-orm/pg-core";

export const authCredentials = pgTable("auth_credentials", {
  id: serial("id").primaryKey(),
  adminPasscodeHash: text("admin_passcode_hash"),
  superadminPasscodeHash: text("superadmin_passcode_hash"),
  claimed: boolean("claimed").default(false),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const menuConfig = pgTable("menu_config", {
  id: serial("id").primaryKey(),
  botName: text("bot_name").default("VaultDrop"),
  botHandle: text("bot_handle").default("vaultdrop_bot"),
  welcomeTitle: text("welcome_title"),
  welcomeSubtitle: text("welcome_subtitle"),
  heroBannerUrl: text("hero_banner_url"),
  gridColumns: integer("grid_columns").default(2),
  showFeaturedStrip: boolean("show_featured_strip").default(true),
  supportGreeting: text("support_greeting"),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const categories = pgTable("categories", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  description: text("description").default(""),
  artworkUrl: text("artwork_url").default(""),
  sortOrder: integer("sort_order").default(0),
});

export const vouchers = pgTable("vouchers", {
  id: text("id").primaryKey(),
  categoryId: text("category_id").notNull(),
  title: text("title").notNull(),
  subtitle: text("subtitle").default(""),
  description: text("description").default(""),
  priceUsd: real("price_usd").notNull(),
  denominationLabel: text("denomination_label").default(""),
  regionLabel: text("region_label").default(""),
  artworkUrl: text("artwork_url").default(""),
  featured: boolean("featured").default(false),
  active: boolean("active").default(true),
  stockStatus: text("stock_status").default("in_stock"),
});

export const networks = pgTable("networks", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  label: text("label").notNull(),
  symbol: text("symbol").notNull(),
  depositAddress: text("deposit_address").notNull(),
  minConfirmations: integer("min_confirmations").default(1),
  enabled: boolean("enabled").default(true),
});

export const customers = pgTable("customers", {
  tgId: text("tg_id").primaryKey(),
  username: text("username").notNull(),
  displayName: text("display_name").notNull(),
  orderCount: integer("order_count").default(0),
  totalSpentUsd: real("total_spent_usd").default(0),
  joinedAt: timestamp("joined_at").defaultNow(),
});

export const orders = pgTable("orders", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  username: text("username").notNull(),
  voucherId: text("voucher_id").notNull(),
  voucherTitle: text("voucher_title").notNull(),
  priceUsd: real("price_usd").notNull(),
  network: text("network").notNull(),
  txHash: text("tx_hash").notNull(),
  deliveredCode: text("delivered_code").notNull(),
  deliveredAt: timestamp("delivered_at").defaultNow(),
  createdAt: timestamp("created_at").defaultNow(),
});

export const stockCodes = pgTable("stock_codes", {
  id: text("id").primaryKey(),
  voucherId: text("voucher_id").notNull(),
  code: text("code").notNull(),
  status: text("status").default("available"),
  importedAt: timestamp("imported_at").defaultNow(),
  revealedAt: timestamp("revealed_at"),
  revokedAt: timestamp("revoked_at"),
});

export const invoices = pgTable("invoices", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  voucherId: text("voucher_id").notNull(),
  voucherTitle: text("voucher_title").notNull(),
  network: text("network").notNull(),
  depositAddress: text("deposit_address").notNull(),
  expectedAmountCrypto: real("expected_amount_crypto").notNull(),
  expectedAmountFormatted: text("expected_amount_formatted").notNull(),
  priceUsd: real("price_usd").notNull(),
  minConfirmations: integer("min_confirmations").default(1),
  status: text("status").default("pending"),
  settlementSignature: text("settlement_signature"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const alerts = pgTable("alerts", {
  id: text("id").primaryKey(),
  action: text("action").notNull(),
  category: text("category").notNull(),
  severity: text("severity").notNull(),
  username: text("username").notNull(),
  summary: text("summary").notNull(),
  detail: text("detail"),
  forwardedToTelegram: boolean("forwarded_to_telegram").default(false),
  createdAt: timestamp("created_at").defaultNow(),
});

export const securitySettings = pgTable("security_settings", {
  id: serial("id").primaryKey(),
  maxActiveInvoicesPerUser: integer("max_active_invoices_per_user").default(3),
  rateLimitMaxActionsPerMinute: integer("rate_limit_max_actions_per_minute").default(30),
  antiDumpProtectionEnabled: boolean("anti_dump_protection_enabled").default(true),
  requireSignedWebhookProof: boolean("require_signed_webhook_proof").default(true),
  telegramAlertsEnabled: boolean("telegram_alerts_enabled").default(false),
  adminChatIds: text("admin_chat_ids").default("70419201"),
  superadminChatIds: text("superadmin_chat_ids").default("81920399"),
  updatedAt: timestamp("updated_at").defaultNow(),
});
