CREATE TABLE "alerts" (
	"id" text PRIMARY KEY,
	"action" text NOT NULL,
	"category" text NOT NULL,
	"severity" text NOT NULL,
	"username" text NOT NULL,
	"summary" text NOT NULL,
	"detail" text,
	"forwarded_to_telegram" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "auth_credentials" (
	"id" serial PRIMARY KEY,
	"admin_passcode_hash" text,
	"superadmin_passcode_hash" text,
	"claimed" boolean DEFAULT false,
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "categories" (
	"id" text PRIMARY KEY,
	"title" text NOT NULL,
	"description" text DEFAULT '',
	"artwork_url" text DEFAULT '',
	"sort_order" integer DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE "customers" (
	"tg_id" text PRIMARY KEY,
	"username" text NOT NULL,
	"display_name" text NOT NULL,
	"order_count" integer DEFAULT 0,
	"total_spent_usd" real DEFAULT 0,
	"joined_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" text PRIMARY KEY,
	"user_id" text NOT NULL,
	"voucher_id" text NOT NULL,
	"voucher_title" text NOT NULL,
	"network" text NOT NULL,
	"deposit_address" text NOT NULL,
	"expected_amount_crypto" real NOT NULL,
	"expected_amount_formatted" text NOT NULL,
	"price_usd" real NOT NULL,
	"min_confirmations" integer DEFAULT 1,
	"status" text DEFAULT 'pending',
	"settlement_signature" text,
	"created_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "menu_config" (
	"id" serial PRIMARY KEY,
	"bot_name" text DEFAULT 'VaultDrop',
	"bot_handle" text DEFAULT 'vaultdrop_bot',
	"welcome_title" text,
	"welcome_subtitle" text,
	"hero_banner_url" text,
	"grid_columns" integer DEFAULT 2,
	"show_featured_strip" boolean DEFAULT true,
	"support_greeting" text,
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "networks" (
	"id" text PRIMARY KEY,
	"name" text NOT NULL,
	"label" text NOT NULL,
	"symbol" text NOT NULL,
	"deposit_address" text NOT NULL,
	"min_confirmations" integer DEFAULT 1,
	"enabled" boolean DEFAULT true
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" text PRIMARY KEY,
	"user_id" text NOT NULL,
	"username" text NOT NULL,
	"voucher_id" text NOT NULL,
	"voucher_title" text NOT NULL,
	"price_usd" real NOT NULL,
	"network" text NOT NULL,
	"tx_hash" text NOT NULL,
	"delivered_code" text NOT NULL,
	"delivered_at" timestamp DEFAULT now(),
	"created_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "security_settings" (
	"id" serial PRIMARY KEY,
	"max_active_invoices_per_user" integer DEFAULT 3,
	"rate_limit_max_actions_per_minute" integer DEFAULT 30,
	"anti_dump_protection_enabled" boolean DEFAULT true,
	"require_signed_webhook_proof" boolean DEFAULT true,
	"telegram_alerts_enabled" boolean DEFAULT false,
	"admin_chat_ids" text DEFAULT '70419201',
	"superadmin_chat_ids" text DEFAULT '81920399',
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "stock_codes" (
	"id" text PRIMARY KEY,
	"voucher_id" text NOT NULL,
	"code" text NOT NULL,
	"status" text DEFAULT 'available',
	"imported_at" timestamp DEFAULT now(),
	"revealed_at" timestamp,
	"revoked_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "vouchers" (
	"id" text PRIMARY KEY,
	"category_id" text NOT NULL,
	"title" text NOT NULL,
	"subtitle" text DEFAULT '',
	"description" text DEFAULT '',
	"price_usd" real NOT NULL,
	"denomination_label" text DEFAULT '',
	"region_label" text DEFAULT '',
	"artwork_url" text DEFAULT '',
	"featured" boolean DEFAULT false,
	"active" boolean DEFAULT true,
	"stock_status" text DEFAULT 'in_stock'
);
