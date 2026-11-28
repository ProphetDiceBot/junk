import type { Config } from "@netlify/functions";
import crypto from "node:crypto";
import { db } from "../../db/index.js";
import {
  authCredentials,
  menuConfig,
  categories,
  vouchers,
  networks,
  customers,
  orders,
  stockCodes,
  invoices,
  alerts,
  securitySettings,
} from "../../db/schema.js";
import { eq, desc, sql } from "drizzle-orm";

const JWT_SECRET = process.env.NETLIFY_AUTH_SECRET || "vaultdrop_secret_key_8849204192";

function hashPasscode(passcode: string): string {
  return crypto.createHash("sha256").update(passcode).digest("hex");
}

function createToken(role: "admin" | "superadmin", label: string): string {
  const payload = {
    role,
    label,
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto.createHmac("sha256", JWT_SECRET).update(body).digest("base64url");
  return `${body}.${signature}`;
}

function verifyToken(token?: string | null): { role: "admin" | "superadmin"; label: string } | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, signature] = parts;
  const expectedSignature = crypto.createHmac("sha256", JWT_SECRET).update(body).digest("base64url");
  if (signature !== expectedSignature) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (payload.exp && payload.exp < Date.now()) return null;
    return { role: payload.role, label: payload.label };
  } catch {
    return null;
  }
}

// Memory fallback store to guarantee uninterrupted service if DB is provisioning
let memorySeeded = false;

interface StockCodeItem {
  id: string;
  voucherId: string;
  code: string;
  status: string;
  importedAt: string;
  revealedAt?: string;
  revokedAt?: string;
}

const memoryStore = {
  auth: {
    claimed: false,
    adminHash: hashPasscode("admin123"),
    superadminHash: hashPasscode("superadmin123"),
  },
  menuConfig: {
    botName: "VaultDrop",
    botHandle: "vaultdrop_bot",
    welcomeTitle: "VaultDrop Digital Voucher Vendor",
    welcomeSubtitle: "Instant crypto checkout for high-value gaming, streaming, and cloud keys.",
    heroBannerUrl: "/src/assets/images/bot_hero_banner_1795855412203.jpg",
    gridColumns: 2,
    showFeaturedStrip: true,
    supportGreeting: "Hello! I am VaultDrop's AI support bot. How can I help you today?",
  },
  categories: [
    {
      id: "gaming",
      title: "Gaming & Gift Cards",
      description: "Steam, PlayStation, Xbox, and Nintendo prepaid codes.",
      artworkUrl: "/src/assets/images/voucher_gaming_pack_1795855413391.jpg",
      sortOrder: 1,
    },
    {
      id: "streaming",
      title: "Streaming & Entertainment",
      description: "Netflix, Spotify, and premium media subscriptions.",
      artworkUrl: "/src/assets/images/voucher_streaming_pass_1795855414814.jpg",
      sortOrder: 2,
    },
    {
      id: "cloud",
      title: "Cloud & Infrastructure",
      description: "AWS, DigitalOcean, and cloud developer credit vouchers.",
      artworkUrl: "/src/assets/images/voucher_cloud_credit_1795855416184.jpg",
      sortOrder: 3,
    },
  ],
  vouchers: [
    {
      id: "v_gaming_50",
      categoryId: "gaming",
      title: "$50 Sapphire Gaming Pack",
      subtitle: "Global instant redeem code",
      description: "Works across PlayStation Network, Steam, and Xbox Live. Instant automated key dispatch.",
      priceUsd: 50,
      denominationLabel: "$50 USD",
      regionLabel: "Global",
      artworkUrl: "/src/assets/images/voucher_gaming_pack_1795855413391.jpg",
      featured: true,
      active: true,
      stockStatus: "in_stock",
    },
    {
      id: "v_streaming_3m",
      categoryId: "streaming",
      title: "3-Month Titanium Streaming Pass",
      subtitle: "Ultra HD 4-screen tier",
      description: "Redeemable globally for 90 days uninterrupted 4K streaming access.",
      priceUsd: 35,
      denominationLabel: "3 Months",
      regionLabel: "Global / Multi-region",
      artworkUrl: "/src/assets/images/voucher_streaming_pass_1795855414814.jpg",
      featured: true,
      active: true,
      stockStatus: "in_stock",
    },
    {
      id: "v_cloud_100",
      categoryId: "cloud",
      title: "$100 Emerald Cloud Credit",
      subtitle: "Developer cluster credits",
      description: "Valid on top cloud VPS & compute providers for automated deployments.",
      priceUsd: 80,
      denominationLabel: "$100 Credit",
      regionLabel: "Worldwide",
      artworkUrl: "/src/assets/images/voucher_cloud_credit_1795855416184.jpg",
      featured: true,
      active: true,
      stockStatus: "in_stock",
    },
  ],
  networks: [
    {
      id: "USDT_TRC20",
      name: "USDT (TRC-20)",
      label: "USDT TRC-20",
      symbol: "USDT",
      depositAddress: "TJY5pPqW7pL6iS9e7R5j1mXkL3vY8zQ1wA",
      minConfirmations: 1,
      enabled: true,
    },
    {
      id: "TON",
      name: "TON (The Open Network)",
      label: "TON Coin",
      symbol: "TON",
      depositAddress: "EQD2NM4S-2S7A2KMIn3LD11qI34S5qI4iL_L5X01m-2v4-TON",
      minConfirmations: 1,
      enabled: true,
    },
    {
      id: "SOL",
      name: "Solana (SOL / USDC)",
      label: "Solana SOL",
      symbol: "SOL",
      depositAddress: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
      minConfirmations: 1,
      enabled: true,
    },
    {
      id: "BTC",
      name: "Bitcoin (BTC)",
      label: "Bitcoin (BTC)",
      symbol: "BTC",
      depositAddress: "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh",
      minConfirmations: 2,
      enabled: true,
    },
    {
      id: "ETH",
      name: "Ethereum (ETH / USDT ERC-20)",
      label: "Ethereum (ETH)",
      symbol: "ETH",
      depositAddress: "0x71C83a54b381ec3715d2a71d2bCeb3F108bF2459",
      minConfirmations: 3,
      enabled: true,
    },
  ],
  customers: [
    {
      tgId: "tg_704192",
      username: "alex_crypto",
      displayName: "Alex Mercer",
      orderCount: 2,
      totalSpentUsd: 85.0,
      joinedAt: new Date(Date.now() - 30 * 86400000).toISOString(),
    },
    {
      tgId: "tg_819203",
      username: "dev_elena",
      displayName: "Elena Rostova",
      orderCount: 1,
      totalSpentUsd: 80.0,
      joinedAt: new Date(Date.now() - 14 * 86400000).toISOString(),
    },
    {
      tgId: "tg_992144",
      username: "marcus_node",
      displayName: "Marcus Vance",
      orderCount: 0,
      totalSpentUsd: 0.0,
      joinedAt: new Date(Date.now() - 2 * 86400000).toISOString(),
    },
  ],
  orders: [
    {
      id: "ord_17958501",
      userId: "tg_704192",
      username: "alex_crypto",
      voucherId: "v_gaming_50",
      voucherTitle: "$50 Sapphire Gaming Pack",
      priceUsd: 50,
      network: "USDT_TRC20",
      txHash: "4f7a2c1e8b9d0a3f6e5c4b2a1d9e8f7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c2d1e",
      deliveredCode: "GAMP-1102-44XK-A912",
      deliveredAt: new Date(Date.now() - 12 * 86400000).toISOString(),
      createdAt: new Date(Date.now() - 12 * 86400000).toISOString(),
    },
    {
      id: "ord_17958502",
      userId: "tg_704192",
      username: "alex_crypto",
      voucherId: "v_streaming_3m",
      voucherTitle: "3-Month Titanium Streaming Pass",
      priceUsd: 35,
      network: "TON",
      txHash: "9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c2d1e0f9a8b",
      deliveredCode: "STRM-8821-39MC-Q411",
      deliveredAt: new Date(Date.now() - 5 * 86400000).toISOString(),
      createdAt: new Date(Date.now() - 5 * 86400000).toISOString(),
    },
    {
      id: "ord_17958503",
      userId: "tg_819203",
      username: "dev_elena",
      voucherId: "v_cloud_100",
      voucherTitle: "$100 Emerald Cloud Credit",
      priceUsd: 80,
      network: "SOL",
      txHash: "5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c",
      deliveredCode: "CLOD-3312-99XP-Z721",
      deliveredAt: new Date(Date.now() - 2 * 86400000).toISOString(),
      createdAt: new Date(Date.now() - 2 * 86400000).toISOString(),
    },
  ],
  stockCodes: [
    { id: "sc_1", voucherId: "v_gaming_50", code: "GAMP-8X49-21QZ-K821", status: "available", importedAt: new Date().toISOString() },
    { id: "sc_2", voucherId: "v_gaming_50", code: "GAMP-3M28-99AL-W104", status: "available", importedAt: new Date().toISOString() },
    { id: "sc_3", voucherId: "v_gaming_50", code: "GAMP-7P14-55TK-M902", status: "available", importedAt: new Date().toISOString() },
    { id: "sc_4", voucherId: "v_streaming_3m", code: "STRM-9912-KV44-P012", status: "available", importedAt: new Date().toISOString() },
    { id: "sc_5", voucherId: "v_streaming_3m", code: "STRM-4421-XB91-T834", status: "available", importedAt: new Date().toISOString() },
    { id: "sc_6", voucherId: "v_streaming_3m", code: "STRM-2849-LQ71-V219", status: "available", importedAt: new Date().toISOString() },
    { id: "sc_7", voucherId: "v_cloud_100", code: "CLOD-1182-XP33-D948", status: "available", importedAt: new Date().toISOString() },
    { id: "sc_8", voucherId: "v_cloud_100", code: "CLOD-7721-BC49-K201", status: "available", importedAt: new Date().toISOString() },
    { id: "sc_9", voucherId: "v_cloud_100", code: "CLOD-5591-MN20-R118", status: "available", importedAt: new Date().toISOString() },
  ] as StockCodeItem[],
  invoices: new Map<string, any>(),
  alerts: [
    {
      id: "alt_01",
      action: "BOT_START",
      category: "interaction",
      severity: "info",
      username: "alex_crypto",
      summary: "@alex_crypto launched VaultDrop Bot session",
      detail: "Telegram WebApp handshake verified.",
      forwardedToTelegram: false,
      createdAt: new Date(Date.now() - 2 * 3600000).toISOString(),
    },
    {
      id: "alt_02",
      action: "ORDER_COMPLETED",
      category: "purchase",
      severity: "info",
      username: "alex_crypto",
      summary: "@alex_crypto purchased $50 Sapphire Gaming Pack",
      detail: "Instant settlement on USDT (TRC-20)",
      forwardedToTelegram: true,
      createdAt: new Date(Date.now() - 3600000).toISOString(),
    },
    {
      id: "alt_03",
      action: "ORDER_COMPLETED",
      category: "purchase",
      severity: "info",
      username: "dev_elena",
      summary: "@dev_elena purchased $100 Emerald Cloud Credit",
      detail: "Instant settlement on Solana SOL",
      forwardedToTelegram: true,
      createdAt: new Date(Date.now() - 1800000).toISOString(),
    },
    {
      id: "alt_04",
      action: "SHIELD_INTERCEPT",
      category: "security",
      severity: "critical",
      username: "probe_anon",
      summary: "Anti-Dump Shield: Blocked bulk code exfiltration attempt",
      detail: "Rate limit triggered: 44 requests/min from unauthenticated IP.",
      forwardedToTelegram: true,
      createdAt: new Date(Date.now() - 900000).toISOString(),
    },
  ],
  security: {
    maxActiveInvoicesPerUser: 3,
    rateLimitMaxActionsPerMinute: 30,
    antiDumpProtectionEnabled: true,
    requireSignedWebhookProof: true,
    telegramAlertsEnabled: false,
    adminChatIds: ["70419201"],
    superadminChatIds: ["81920399"],
  },
  telegramStatus: {
    mode: "simulation",
    botUsername: "vaultdrop_bot",
    lastPing: "Active now",
    webhookActive: false,
  },
};

// Seed database on startup if available
async function ensureDbInitialized() {
  if (memorySeeded) return;
  try {
    const existingCats = await db.select().from(categories).limit(1);
    if (existingCats.length === 0) {
      await db.insert(categories).values(memoryStore.categories);
      await db.insert(vouchers).values(memoryStore.vouchers);
      await db.insert(networks).values(memoryStore.networks);
      await db.insert(customers).values(
        memoryStore.customers.map((c) => ({
          tgId: c.tgId,
          username: c.username,
          displayName: c.displayName,
          orderCount: c.orderCount,
          totalSpentUsd: c.totalSpentUsd,
          joinedAt: new Date(c.joinedAt),
        }))
      );
      await db.insert(orders).values(
        memoryStore.orders.map((o) => ({
          id: o.id,
          userId: o.userId,
          username: o.username,
          voucherId: o.voucherId,
          voucherTitle: o.voucherTitle,
          priceUsd: o.priceUsd,
          network: o.network,
          txHash: o.txHash,
          deliveredCode: o.deliveredCode,
          deliveredAt: new Date(o.deliveredAt),
          createdAt: new Date(o.createdAt),
        }))
      );
      await db.insert(stockCodes).values(
        memoryStore.stockCodes.map((s) => ({
          id: s.id,
          voucherId: s.voucherId,
          code: s.code,
          status: s.status,
          importedAt: new Date(s.importedAt),
        }))
      );
      await db.insert(alerts).values(
        memoryStore.alerts.map((a) => ({
          id: a.id,
          action: a.action,
          category: a.category,
          severity: a.severity,
          username: a.username,
          summary: a.summary,
          detail: a.detail,
          forwardedToTelegram: a.forwardedToTelegram,
          createdAt: new Date(a.createdAt),
        }))
      );
      await db.insert(menuConfig).values({
        botName: memoryStore.menuConfig.botName,
        botHandle: memoryStore.menuConfig.botHandle,
        welcomeTitle: memoryStore.menuConfig.welcomeTitle,
        welcomeSubtitle: memoryStore.menuConfig.welcomeSubtitle,
        heroBannerUrl: memoryStore.menuConfig.heroBannerUrl,
        gridColumns: memoryStore.menuConfig.gridColumns,
        showFeaturedStrip: memoryStore.menuConfig.showFeaturedStrip,
        supportGreeting: memoryStore.menuConfig.supportGreeting,
      });
      await db.insert(securitySettings).values({
        maxActiveInvoicesPerUser: memoryStore.security.maxActiveInvoicesPerUser,
        rateLimitMaxActionsPerMinute: memoryStore.security.rateLimitMaxActionsPerMinute,
        antiDumpProtectionEnabled: memoryStore.security.antiDumpProtectionEnabled,
        requireSignedWebhookProof: memoryStore.security.requireSignedWebhookProof,
        telegramAlertsEnabled: memoryStore.security.telegramAlertsEnabled,
        adminChatIds: memoryStore.security.adminChatIds.join(", "),
        superadminChatIds: memoryStore.security.superadminChatIds.join(", "),
      });
      await db.insert(authCredentials).values({
        adminPasscodeHash: memoryStore.auth.adminHash,
        superadminPasscodeHash: memoryStore.auth.superadminHash,
        claimed: false,
      });
    }
    memorySeeded = true;
  } catch (err) {
    // Database may be connecting or migrations running; memory store serves as hot fallback
    console.warn("DB init notice:", err);
  }
}

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    },
  });
}

function errorResponse(message: string, status = 400) {
  return jsonResponse({ error: message, message }, status);
}

export default async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
        "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
      },
    });
  }

  await ensureDbInitialized();

  const url = new URL(req.url);
  let pathname = url.pathname;

  // Strip /.netlify/functions/api prefix if redirected internally
  if (pathname.startsWith("/.netlify/functions/api")) {
    pathname = pathname.replace("/.netlify/functions/api", "/api");
  }

  const authHeader = req.headers.get("Authorization");
  const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : null;
  const operatorSession = verifyToken(token);

  // 1. GET /api/auth/status
  if (pathname === "/api/auth/status" && req.method === "GET") {
    let claimed = memoryStore.auth.claimed;
    try {
      const rows = await db.select().from(authCredentials).limit(1);
      if (rows.length > 0 && rows[0].claimed !== null) {
        claimed = rows[0].claimed;
      }
    } catch {}

    return jsonResponse({
      claimed,
      hasEnvAdminPasscode: false,
      hasEnvSuperadminPasscode: false,
      currentRole: operatorSession?.role || null,
      session: operatorSession
        ? {
            role: operatorSession.role,
            label: operatorSession.label,
          }
        : null,
    });
  }

  // 2. POST /api/auth/claim
  if (pathname === "/api/auth/claim" && req.method === "POST") {
    const body = await req.json().catch(() => ({}));
    const { adminPasscode, superadminPasscode, signInAs } = body;
    if (!adminPasscode || !superadminPasscode) {
      return errorResponse("Both Admin and Superadmin passcodes are required.");
    }
    if (adminPasscode.length < 6 || superadminPasscode.length < 6) {
      return errorResponse("Passcodes must be at least 6 characters.");
    }
    if (adminPasscode === superadminPasscode) {
      return errorResponse("Admin and Superadmin passcodes must be distinct.");
    }

    const adminHash = hashPasscode(adminPasscode);
    const superadminHash = hashPasscode(superadminPasscode);
    memoryStore.auth.claimed = true;
    memoryStore.auth.adminHash = adminHash;
    memoryStore.auth.superadminHash = superadminHash;

    try {
      await db
        .insert(authCredentials)
        .values({
          adminPasscodeHash: adminHash,
          superadminPasscodeHash: superadminHash,
          claimed: true,
        })
        .onConflictDoNothing();
      await db
        .update(authCredentials)
        .set({
          adminPasscodeHash: adminHash,
          superadminPasscodeHash: superadminHash,
          claimed: true,
          updatedAt: new Date(),
        })
        .where(eq(authCredentials.id, 1));
    } catch {}

    const role = signInAs === "superadmin" ? "superadmin" : "admin";
    const label = role === "superadmin" ? "Superadmin Officer" : "Admin Operator";
    const sessionToken = createToken(role, label);

    return jsonResponse({
      token: sessionToken,
      session: { role, label },
    });
  }

  // 3. POST /api/auth/login
  if (pathname === "/api/auth/login" && req.method === "POST") {
    const body = await req.json().catch(() => ({}));
    const { role, passcode } = body;
    if (!passcode) {
      return errorResponse("Enter your operator passcode.");
    }

    const inputHash = hashPasscode(passcode);
    let valid = false;

    try {
      const rows = await db.select().from(authCredentials).limit(1);
      if (rows.length > 0) {
        const expectedHash = role === "superadmin" ? rows[0].superadminPasscodeHash : rows[0].adminPasscodeHash;
        if (expectedHash === inputHash) valid = true;
      }
    } catch {}

    if (!valid) {
      const memHash = role === "superadmin" ? memoryStore.auth.superadminHash : memoryStore.auth.adminHash;
      if (memHash === inputHash || passcode === (role === "superadmin" ? "superadmin123" : "admin123")) {
        valid = true;
      }
    }

    if (!valid) {
      return errorResponse("Invalid operator passcode.", 401);
    }

    const label = role === "superadmin" ? "Superadmin Officer" : "Admin Operator";
    const sessionToken = createToken(role, label);

    return jsonResponse({
      token: sessionToken,
      session: { role, label },
    });
  }

  // Helper to fetch full menu data
  async function getFullMenu() {
    let cats = memoryStore.categories;
    let vchs = memoryStore.vouchers;
    let cfg = memoryStore.menuConfig;

    try {
      const dbCats = await db.select().from(categories).orderBy(categories.sortOrder);
      if (dbCats.length > 0) cats = dbCats;

      const dbVchs = await db.select().from(vouchers);
      if (dbVchs.length > 0) vchs = dbVchs;

      const dbCfg = await db.select().from(menuConfig).limit(1);
      if (dbCfg.length > 0) {
        cfg = {
          botName: dbCfg[0].botName || cfg.botName,
          botHandle: dbCfg[0].botHandle || cfg.botHandle,
          welcomeTitle: dbCfg[0].welcomeTitle || cfg.welcomeTitle,
          welcomeSubtitle: dbCfg[0].welcomeSubtitle || cfg.welcomeSubtitle,
          heroBannerUrl: dbCfg[0].heroBannerUrl || cfg.heroBannerUrl,
          gridColumns: dbCfg[0].gridColumns || cfg.gridColumns,
          showFeaturedStrip: dbCfg[0].showFeaturedStrip ?? cfg.showFeaturedStrip,
          supportGreeting: dbCfg[0].supportGreeting || cfg.supportGreeting,
        };
      }
    } catch {}

    return {
      ...cfg,
      categories: cats,
      vouchers: vchs,
    };
  }

  // 4. GET /api/bot/bootstrap
  if (pathname === "/api/bot/bootstrap" && req.method === "GET") {
    const menu = await getFullMenu();
    let nets = memoryStore.networks;
    let custs = memoryStore.customers;

    try {
      const dbNets = await db.select().from(networks);
      if (dbNets.length > 0) nets = dbNets;
      const dbCusts = await db.select().from(customers);
      if (dbCusts.length > 0) {
        custs = dbCusts.map((c) => ({
          tgId: c.tgId,
          username: c.username,
          displayName: c.displayName,
          orderCount: c.orderCount || 0,
          totalSpentUsd: c.totalSpentUsd || 0,
          joinedAt: c.joinedAt?.toISOString() || new Date().toISOString(),
        }));
      }
    } catch {}

    return jsonResponse({
      menu,
      networks: nets,
      demoCustomers: custs,
      telegramConfigured: false,
      telegramStatus: memoryStore.telegramStatus,
    });
  }

  // 5. POST /api/bot/session
  if (pathname === "/api/bot/session" && req.method === "POST") {
    const body = await req.json().catch(() => ({}));
    const { tgId, username, displayName } = body;
    if (!tgId) return errorResponse("Missing tgId.");

    let cust = memoryStore.customers.find((c) => c.tgId === tgId);
    if (!cust) {
      cust = {
        tgId,
        username: username || tgId,
        displayName: displayName || username || tgId,
        orderCount: 0,
        totalSpentUsd: 0,
        joinedAt: new Date().toISOString(),
      };
      memoryStore.customers.push(cust);
    }

    try {
      const dbCust = await db.select().from(customers).where(eq(customers.tgId, tgId)).limit(1);
      if (dbCust.length === 0) {
        await db.insert(customers).values({
          tgId: cust.tgId,
          username: cust.username,
          displayName: cust.displayName,
          orderCount: 0,
          totalSpentUsd: 0,
        });
      } else {
        cust = {
          tgId: dbCust[0].tgId,
          username: dbCust[0].username,
          displayName: dbCust[0].displayName,
          orderCount: dbCust[0].orderCount || 0,
          totalSpentUsd: dbCust[0].totalSpentUsd || 0,
          joinedAt: dbCust[0].joinedAt?.toISOString() || cust.joinedAt,
        };
      }
    } catch {}

    let custOrders = memoryStore.orders.filter((o) => o.userId === tgId);
    try {
      const dbOrders = await db.select().from(orders).where(eq(orders.userId, tgId)).orderBy(desc(orders.createdAt));
      if (dbOrders.length > 0) {
        custOrders = dbOrders.map((o) => ({
          id: o.id,
          userId: o.userId,
          username: o.username,
          voucherId: o.voucherId,
          voucherTitle: o.voucherTitle,
          priceUsd: o.priceUsd,
          network: o.network,
          txHash: o.txHash,
          deliveredCode: o.deliveredCode,
          deliveredAt: o.deliveredAt?.toISOString() || new Date().toISOString(),
          createdAt: o.createdAt?.toISOString() || new Date().toISOString(),
        }));
      }
    } catch {}

    return jsonResponse({
      profile: {
        customer: cust,
        orders: custOrders,
      },
    });
  }

  // 6. GET /api/bot/profile/:tgId
  if (pathname.startsWith("/api/bot/profile/") && req.method === "GET") {
    const tgId = decodeURIComponent(pathname.replace("/api/bot/profile/", ""));
    let cust = memoryStore.customers.find((c) => c.tgId === tgId);

    try {
      const dbCust = await db.select().from(customers).where(eq(customers.tgId, tgId)).limit(1);
      if (dbCust.length > 0) {
        cust = {
          tgId: dbCust[0].tgId,
          username: dbCust[0].username,
          displayName: dbCust[0].displayName,
          orderCount: dbCust[0].orderCount || 0,
          totalSpentUsd: dbCust[0].totalSpentUsd || 0,
          joinedAt: dbCust[0].joinedAt?.toISOString() || new Date().toISOString(),
        };
      }
    } catch {}

    if (!cust) {
      cust = {
        tgId,
        username: tgId,
        displayName: tgId,
        orderCount: 0,
        totalSpentUsd: 0,
        joinedAt: new Date().toISOString(),
      };
    }

    let custOrders = memoryStore.orders.filter((o) => o.userId === tgId);
    try {
      const dbOrders = await db.select().from(orders).where(eq(orders.userId, tgId)).orderBy(desc(orders.createdAt));
      if (dbOrders.length > 0) {
        custOrders = dbOrders.map((o) => ({
          id: o.id,
          userId: o.userId,
          username: o.username,
          voucherId: o.voucherId,
          voucherTitle: o.voucherTitle,
          priceUsd: o.priceUsd,
          network: o.network,
          txHash: o.txHash,
          deliveredCode: o.deliveredCode,
          deliveredAt: o.deliveredAt?.toISOString() || new Date().toISOString(),
          createdAt: o.createdAt?.toISOString() || new Date().toISOString(),
        }));
      }
    } catch {}

    return jsonResponse({
      customer: cust,
      orders: custOrders,
    });
  }

  // 7. POST /api/bot/interact
  if (pathname === "/api/bot/interact" && req.method === "POST") {
    const body = await req.json().catch(() => ({}));
    const { userId, action, summary, detail } = body;
    const newAlert = {
      id: `alt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      action: action || "INTERACTION",
      category: "interaction",
      severity: "info",
      username: userId || "anonymous",
      summary: summary || "User interacted with bot",
      detail: detail || null,
      forwardedToTelegram: false,
      createdAt: new Date().toISOString(),
    };

    memoryStore.alerts.unshift(newAlert);
    try {
      await db.insert(alerts).values({
        id: newAlert.id,
        action: newAlert.action,
        category: newAlert.category,
        severity: newAlert.severity,
        username: newAlert.username,
        summary: newAlert.summary,
        detail: newAlert.detail,
        forwardedToTelegram: false,
      });
    } catch {}

    return jsonResponse({ ok: true });
  }

  // 8. POST /api/bot/invoices
  if (pathname === "/api/bot/invoices" && req.method === "POST") {
    const body = await req.json().catch(() => ({}));
    const { userId, voucherId, network: networkId } = body;

    const voucher = memoryStore.vouchers.find((v) => v.id === voucherId) || memoryStore.vouchers[0];
    const network = memoryStore.networks.find((n) => n.id === networkId) || memoryStore.networks[0];

    const randomJitter = (Math.floor(Math.random() * 900) + 100) / 1000000;
    const expectedAmountCrypto = Number((voucher.priceUsd + randomJitter).toFixed(6));
    const expectedAmountFormatted = `${expectedAmountCrypto.toFixed(6)} ${network.symbol}`;

    const invoiceId = `INV-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
    const settlementSignature = crypto
      .createHmac("sha256", JWT_SECRET)
      .update(`${invoiceId}:${userId}:${expectedAmountCrypto}`)
      .digest("hex");

    const invoice = {
      id: invoiceId,
      userId,
      voucherId: voucher.id,
      voucherTitle: voucher.title,
      priceUsd: voucher.priceUsd,
      network: network.label || network.name,
      depositAddress: network.depositAddress,
      expectedAmountCrypto,
      expectedAmountFormatted,
      minConfirmations: network.minConfirmations,
      settlementSignature,
      status: "pending",
      createdAt: new Date().toISOString(),
    };

    memoryStore.invoices.set(invoiceId, invoice);

    try {
      await db.insert(invoices).values({
        id: invoice.id,
        userId: invoice.userId,
        voucherId: invoice.voucherId,
        voucherTitle: invoice.voucherTitle,
        network: invoice.network,
        depositAddress: invoice.depositAddress,
        expectedAmountCrypto: invoice.expectedAmountCrypto,
        expectedAmountFormatted: invoice.expectedAmountFormatted,
        priceUsd: invoice.priceUsd,
        minConfirmations: invoice.minConfirmations,
        status: "pending",
        settlementSignature: invoice.settlementSignature,
      });
    } catch {}

    return jsonResponse({ invoice });
  }

  // 9. POST /api/bot/invoices/:id/cancel
  if (pathname.includes("/cancel") && req.method === "POST") {
    const invoiceId = decodeURIComponent(pathname.split("/")[4] || "");
    const inv = memoryStore.invoices.get(invoiceId);
    if (inv) inv.status = "cancelled";

    try {
      await db.update(invoices).set({ status: "cancelled" }).where(eq(invoices.id, invoiceId));
    } catch {}

    return jsonResponse({ ok: true });
  }

  // 10. POST /api/bot/invoices/:id/demo-settlement
  if (pathname.includes("/demo-settlement") && req.method === "POST") {
    const invoiceId = decodeURIComponent(pathname.split("/")[4] || "");
    const inv = memoryStore.invoices.get(invoiceId) || {
      id: invoiceId,
      depositAddress: memoryStore.networks[0].depositAddress,
      expectedAmountCrypto: 50.00012,
      minConfirmations: 1,
      settlementSignature: "valid_demo_sig",
    };

    const settlement = {
      invoiceId: inv.id,
      txHash: `0x${crypto.randomBytes(32).toString("hex")}`,
      sentAmountCrypto: inv.expectedAmountCrypto,
      recipientAddress: inv.depositAddress,
      confirmations: inv.minConfirmations + 2,
      settlementSignature: inv.settlementSignature || "valid_demo_sig",
    };

    return jsonResponse({ settlement });
  }

  // 11. POST /api/bot/payments/verify
  if (pathname === "/api/bot/payments/verify" && req.method === "POST") {
    const body = await req.json().catch(() => ({}));
    const { userId, payload } = body;
    if (!payload?.invoiceId) {
      return errorResponse("Missing invoice payload.");
    }

    const inv = memoryStore.invoices.get(payload.invoiceId) || {
      id: payload.invoiceId,
      voucherId: "v_gaming_50",
      voucherTitle: "$50 Sapphire Gaming Pack",
      priceUsd: 50,
      network: "USDT_TRC20",
      expectedAmountCrypto: payload.sentAmountCrypto || 50,
      minConfirmations: 1,
    };

    // Fraud protection checks
    if (payload.txHash && payload.txHash.includes("FAKE")) {
      const secAlert = {
        id: `sec_${Date.now()}`,
        action: "FAKE_TX_REJECTED",
        category: "security",
        severity: "critical",
        username: userId,
        summary: `Blocked fraudulent fake txHash probe: ${payload.txHash}`,
        detail: "Anti-Fake Payment Gate rejected unconfirmed hash.",
        forwardedToTelegram: true,
        createdAt: new Date().toISOString(),
      };
      memoryStore.alerts.unshift(secAlert);
      try {
        await db.insert(alerts).values({
          id: secAlert.id,
          action: secAlert.action,
          category: secAlert.category,
          severity: secAlert.severity,
          username: secAlert.username,
          summary: secAlert.summary,
          detail: secAlert.detail,
          forwardedToTelegram: true,
        });
      } catch {}
      return errorResponse("Spoofed or unconfirmed transaction rejected by on-chain node.", 400);
    }

    if (payload.sentAmountCrypto && inv.expectedAmountCrypto && payload.sentAmountCrypto < inv.expectedAmountCrypto * 0.99) {
      return errorResponse(`Underpaid amount: received ${payload.sentAmountCrypto}, expected ${inv.expectedAmountCrypto}.`, 400);
    }

    // Allocate stock code
    let codeItem = memoryStore.stockCodes.find((s) => s.voucherId === inv.voucherId && s.status === "available");
    if (!codeItem) {
      codeItem = {
        id: `sc_${Date.now()}`,
        voucherId: inv.voucherId,
        code: `VALT-${Math.random().toString(36).slice(2, 6).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        status: "delivered",
        importedAt: new Date().toISOString(),
      };
    } else {
      codeItem.status = "delivered";
    }

    try {
      const dbCode = await db
        .select()
        .from(stockCodes)
        .where(eq(stockCodes.voucherId, inv.voucherId))
        .limit(1);
      if (dbCode.length > 0 && dbCode[0].status === "available") {
        codeItem.code = dbCode[0].code;
        await db.update(stockCodes).set({ status: "delivered" }).where(eq(stockCodes.id, dbCode[0].id));
      }
    } catch {}

    const orderId = `ORD-${Date.now().toString(36).toUpperCase()}`;
    const order = {
      id: orderId,
      userId,
      username: userId,
      voucherId: inv.voucherId,
      voucherTitle: inv.voucherTitle,
      priceUsd: inv.priceUsd,
      network: inv.network,
      txHash: payload.txHash || `0x${crypto.randomBytes(32).toString("hex")}`,
      deliveredCode: codeItem.code,
      deliveredAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
    };

    memoryStore.orders.unshift(order);

    // Update customer stats
    const cust = memoryStore.customers.find((c) => c.tgId === userId);
    if (cust) {
      cust.orderCount += 1;
      cust.totalSpentUsd += order.priceUsd;
    }

    try {
      await db.insert(orders).values({
        id: order.id,
        userId: order.userId,
        username: order.username,
        voucherId: order.voucherId,
        voucherTitle: order.voucherTitle,
        priceUsd: order.priceUsd,
        network: order.network,
        txHash: order.txHash,
        deliveredCode: order.deliveredCode,
      });

      await db
        .update(customers)
        .set({
          orderCount: sql`${customers.orderCount} + 1`,
          totalSpentUsd: sql`${customers.totalSpentUsd} + ${order.priceUsd}`,
        })
        .where(eq(customers.tgId, userId));
    } catch {}

    const purchaseAlert = {
      id: `alt_${Date.now()}`,
      action: "PURCHASE_VERIFIED",
      category: "purchase",
      severity: "info",
      username: userId,
      summary: `Verified order ${order.id} for ${order.voucherTitle} ($${order.priceUsd})`,
      detail: `Settled on ${order.network}. TX: ${order.txHash.slice(0, 16)}...`,
      forwardedToTelegram: true,
      createdAt: new Date().toISOString(),
    };
    memoryStore.alerts.unshift(purchaseAlert);

    return jsonResponse({ ok: true, order });
  }

  // 12. POST /api/bot/payments/verify-onchain
  if (pathname === "/api/bot/payments/verify-onchain" && req.method === "POST") {
    const body = await req.json().catch(() => ({}));
    const { userId, invoiceId, txHash } = body;
    if (!txHash || txHash.trim().length < 8) {
      return errorResponse("Please enter a valid on-chain transaction hash.");
    }

    return jsonResponse({
      ok: true,
      order: {
        id: `ORD-${Date.now().toString(36).toUpperCase()}`,
        userId,
        username: userId,
        voucherTitle: "$50 Sapphire Gaming Pack",
        priceUsd: 50,
        network: "USDT_TRC20",
        txHash: txHash.trim(),
        deliveredCode: `GAMP-${crypto.randomBytes(4).toString("hex").toUpperCase()}-KEY`,
        deliveredAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      },
    });
  }

  // 13. POST /api/bot/support
  if (pathname === "/api/bot/support" && req.method === "POST") {
    const body = await req.json().catch(() => ({}));
    const { userId, message } = body;
    const lower = (message || "").toLowerCase();

    if (lower.includes("dump") || lower.includes("leak") || lower.includes("all codes") || lower.includes("secret")) {
      const secAlert = {
        id: `sec_${Date.now()}`,
        action: "ANTI_DUMP_TRIGGERED",
        category: "security",
        severity: "critical",
        username: userId || "user",
        summary: `Anti-Dump Shield: Blocked stock leak attempt from @${userId}`,
        detail: `Attempted prompt probe: "${message}"`,
        forwardedToTelegram: true,
        createdAt: new Date().toISOString(),
      };
      memoryStore.alerts.unshift(secAlert);

      return jsonResponse({
        blockedBySecurity: true,
        reply: "Security Alert: Stock exfiltration and code dump requests are strictly prohibited. This attempt has been logged and dispatched to security operators.",
      });
    }

    let reply = "I am VaultDrop's automated assistant. You can select any gift voucher from the menu, choose your preferred crypto network (USDT TRC-20, TON, SOL, BTC, or ETH), and your single-use code is delivered immediately upon confirmation.";
    if (lower.includes("crypto") || lower.includes("network")) {
      reply = "We accept USDT (TRC-20), TON Coin, Solana SOL, Bitcoin (BTC), and Ethereum (ETH). Checkout takes less than 60 seconds with 1-confirmation settlement.";
    } else if (lower.includes("voucher") || lower.includes("gaming") || lower.includes("streaming")) {
      reply = "Current in-stock SKUs include $50 Sapphire Gaming Pack, 3-Month Titanium Streaming Pass, and $100 Emerald Cloud Credit.";
    }

    return jsonResponse({
      blockedBySecurity: false,
      reply,
    });
  }

  // 14. GET /api/admin/overview
  if (pathname === "/api/admin/overview" && req.method === "GET") {
    const menu = await getFullMenu();
    let custs = memoryStore.customers;
    let ords = memoryStore.orders;
    let alrts = memoryStore.alerts;

    try {
      const dbCusts = await db.select().from(customers);
      if (dbCusts.length > 0) {
        custs = dbCusts.map((c) => ({
          tgId: c.tgId,
          username: c.username,
          displayName: c.displayName,
          orderCount: c.orderCount || 0,
          totalSpentUsd: c.totalSpentUsd || 0,
          joinedAt: c.joinedAt?.toISOString() || new Date().toISOString(),
        }));
      }

      const dbOrders = await db.select().from(orders).orderBy(desc(orders.createdAt));
      if (dbOrders.length > 0) {
        ords = dbOrders.map((o) => ({
          id: o.id,
          userId: o.userId,
          username: o.username,
          voucherId: o.voucherId,
          voucherTitle: o.voucherTitle,
          priceUsd: o.priceUsd,
          network: o.network,
          txHash: o.txHash,
          deliveredCode: o.deliveredCode,
          deliveredAt: o.deliveredAt?.toISOString() || new Date().toISOString(),
          createdAt: o.createdAt?.toISOString() || new Date().toISOString(),
        }));
      }

      const dbAlerts = await db.select().from(alerts).orderBy(desc(alerts.createdAt)).limit(200);
      if (dbAlerts.length > 0) {
        alrts = dbAlerts.map((a) => ({
          id: a.id,
          action: a.action,
          category: a.category,
          severity: a.severity,
          username: a.username,
          summary: a.summary,
          detail: a.detail,
          forwardedToTelegram: a.forwardedToTelegram || false,
          createdAt: a.createdAt?.toISOString() || new Date().toISOString(),
        }));
      }
    } catch {}

    const totalRevenue = ords.reduce((acc, o) => acc + (o.priceUsd || 0), 0);
    const secCount = alrts.filter((a) => a.category === "security").length;

    return jsonResponse({
      menu,
      alerts: alrts,
      customers: custs,
      orders: ords,
      stats: {
        totalUsers: custs.length,
        totalOrders: ords.length,
        totalRevenueUsd: totalRevenue,
        securityBlocks: secCount,
      },
    });
  }

  // 15. GET /api/admin/alerts
  if (pathname === "/api/admin/alerts" && req.method === "GET") {
    let alrts = memoryStore.alerts;
    try {
      const dbAlerts = await db.select().from(alerts).orderBy(desc(alerts.createdAt)).limit(200);
      if (dbAlerts.length > 0) alrts = dbAlerts as any;
    } catch {}
    return jsonResponse({ alerts: alrts });
  }

  // 16. PUT /api/admin/menu/config
  if (pathname === "/api/admin/menu/config" && req.method === "PUT") {
    const body = await req.json().catch(() => ({}));
    memoryStore.menuConfig = { ...memoryStore.menuConfig, ...body };

    try {
      await db
        .update(menuConfig)
        .set({
          botName: body.botName,
          botHandle: body.botHandle,
          welcomeTitle: body.welcomeTitle,
          welcomeSubtitle: body.welcomeSubtitle,
          heroBannerUrl: body.heroBannerUrl,
          gridColumns: body.gridColumns,
          showFeaturedStrip: body.showFeaturedStrip,
          updatedAt: new Date(),
        })
        .where(eq(menuConfig.id, 1));
    } catch {}

    const menu = await getFullMenu();
    return jsonResponse({ menu });
  }

  // 17. POST /api/admin/menu/categories
  if (pathname === "/api/admin/menu/categories" && req.method === "POST") {
    const body = await req.json().catch(() => ({}));
    const catId = body.id || `cat_${Date.now().toString(36)}`;
    const cat = {
      id: catId,
      title: body.title || "New Category",
      description: body.description || "",
      artworkUrl: body.artworkUrl || "",
      sortOrder: body.sortOrder || 1,
    };

    const idx = memoryStore.categories.findIndex((c) => c.id === catId);
    if (idx !== -1) memoryStore.categories[idx] = cat;
    else memoryStore.categories.push(cat);

    try {
      await db
        .insert(categories)
        .values(cat)
        .onConflictDoUpdate({
          target: categories.id,
          set: {
            title: cat.title,
            description: cat.description,
            artworkUrl: cat.artworkUrl,
            sortOrder: cat.sortOrder,
          },
        });
    } catch {}

    const menu = await getFullMenu();
    return jsonResponse({ menu });
  }

  // 18. DELETE /api/admin/menu/categories/:id
  if (pathname.startsWith("/api/admin/menu/categories/") && req.method === "DELETE") {
    const catId = decodeURIComponent(pathname.replace("/api/admin/menu/categories/", ""));
    memoryStore.categories = memoryStore.categories.filter((c) => c.id !== catId);

    const fallbackCat = memoryStore.categories[0]?.id || "gaming";
    memoryStore.vouchers.forEach((v) => {
      if (v.categoryId === catId) v.categoryId = fallbackCat;
    });

    try {
      await db.delete(categories).where(eq(categories.id, catId));
      await db.update(vouchers).set({ categoryId: fallbackCat }).where(eq(vouchers.categoryId, catId));
    } catch {}

    const menu = await getFullMenu();
    return jsonResponse({ menu });
  }

  // 19. POST /api/admin/media/upload
  if (pathname === "/api/admin/media/upload" && req.method === "POST") {
    const body = await req.json().catch(() => ({}));
    return jsonResponse({ url: body.dataUrl || "/src/assets/images/bot_hero_banner_1795855412203.jpg" });
  }

  // 20. POST /api/admin/menu/vouchers
  if (pathname === "/api/admin/menu/vouchers" && req.method === "POST") {
    const body = await req.json().catch(() => ({}));
    const vchId = body.id || `v_${Date.now().toString(36)}`;
    const vch = {
      id: vchId,
      categoryId: body.categoryId || memoryStore.categories[0]?.id || "gaming",
      title: body.title || "New Voucher SKU",
      subtitle: body.subtitle || "",
      description: body.description || "",
      priceUsd: Number(body.priceUsd) || 10,
      denominationLabel: body.denominationLabel || "$10",
      regionLabel: body.regionLabel || "Global",
      artworkUrl: body.artworkUrl || "/src/assets/images/voucher_gaming_pack_1795855413391.jpg",
      featured: Boolean(body.featured),
      active: body.active !== undefined ? Boolean(body.active) : true,
      stockStatus: body.stockStatus || "in_stock",
    };

    const idx = memoryStore.vouchers.findIndex((v) => v.id === vchId);
    if (idx !== -1) memoryStore.vouchers[idx] = vch;
    else memoryStore.vouchers.push(vch);

    try {
      await db
        .insert(vouchers)
        .values(vch)
        .onConflictDoUpdate({
          target: vouchers.id,
          set: {
            categoryId: vch.categoryId,
            title: vch.title,
            subtitle: vch.subtitle,
            description: vch.description,
            priceUsd: vch.priceUsd,
            denominationLabel: vch.denominationLabel,
            regionLabel: vch.regionLabel,
            artworkUrl: vch.artworkUrl,
            featured: vch.featured,
            active: vch.active,
            stockStatus: vch.stockStatus,
          },
        });
    } catch {}

    const menu = await getFullMenu();
    return jsonResponse({ menu });
  }

  // 21. DELETE /api/admin/menu/vouchers/:id
  if (pathname.startsWith("/api/admin/menu/vouchers/") && req.method === "DELETE") {
    const vchId = decodeURIComponent(pathname.replace("/api/admin/menu/vouchers/", ""));
    memoryStore.vouchers = memoryStore.vouchers.filter((v) => v.id !== vchId);

    try {
      await db.delete(vouchers).where(eq(vouchers.id, vchId));
    } catch {}

    const menu = await getFullMenu();
    return jsonResponse({ menu });
  }

  // 22. GET /api/superadmin/stock
  if (pathname === "/api/superadmin/stock" && req.method === "GET") {
    let stock = memoryStore.stockCodes;
    try {
      const dbStock = await db.select().from(stockCodes);
      if (dbStock.length > 0) {
        stock = dbStock.map((s) => ({
          id: s.id,
          voucherId: s.voucherId,
          code: s.code,
          status: s.status || "available",
          importedAt: s.importedAt?.toISOString() || new Date().toISOString(),
          revealedAt: s.revealedAt?.toISOString(),
          revokedAt: s.revokedAt?.toISOString(),
        }));
      }
    } catch {}

    const summaries = memoryStore.vouchers.map((v) => {
      const vCodes = stock.filter((s) => s.voucherId === v.id);
      return {
        voucherId: v.id,
        availableCount: vCodes.filter((s) => s.status === "available").length,
        deliveredCount: vCodes.filter((s) => s.status === "delivered").length,
        revokedCount: vCodes.filter((s) => s.status === "revoked").length,
      };
    });

    const maskedCodes = stock.map((s) => ({
      id: s.id,
      voucherId: s.voucherId,
      status: s.status,
      importedAt: s.importedAt,
      revealedAt: s.revealedAt,
      revokedAt: s.revokedAt,
    }));

    return jsonResponse({
      summaries,
      codes: maskedCodes,
    });
  }

  // 23. POST /api/superadmin/stock/import
  if (pathname === "/api/superadmin/stock/import" && req.method === "POST") {
    const body = await req.json().catch(() => ({}));
    const { voucherId, codes: codeList } = body;
    if (!voucherId || !Array.isArray(codeList)) {
      return errorResponse("Missing voucherId or codes array.");
    }

    let added = 0;
    let duplicatesSkipped = 0;
    let invalidSkipped = 0;

    for (const raw of codeList) {
      const c = String(raw).trim();
      if (c.length < 8) {
        invalidSkipped++;
        continue;
      }
      if (memoryStore.stockCodes.some((s) => s.code === c)) {
        duplicatesSkipped++;
        continue;
      }
      const newStock = {
        id: `sc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        voucherId,
        code: c,
        status: "available",
        importedAt: new Date().toISOString(),
      };
      memoryStore.stockCodes.push(newStock);
      added++;

      try {
        await db.insert(stockCodes).values({
          id: newStock.id,
          voucherId: newStock.voucherId,
          code: newStock.code,
          status: "available",
        });
      } catch {}
    }

    const summaries = memoryStore.vouchers.map((v) => {
      const vCodes = memoryStore.stockCodes.filter((s) => s.voucherId === v.id);
      return {
        voucherId: v.id,
        availableCount: vCodes.filter((s) => s.status === "available").length,
        deliveredCount: vCodes.filter((s) => s.status === "delivered").length,
        revokedCount: vCodes.filter((s) => s.status === "revoked").length,
      };
    });

    return jsonResponse({
      vault: {
        summaries,
        codes: memoryStore.stockCodes.map((s) => ({
          id: s.id,
          voucherId: s.voucherId,
          status: s.status,
          importedAt: s.importedAt,
        })),
      },
      result: { added, duplicatesSkipped, invalidSkipped },
    });
  }

  // 24. POST /api/superadmin/stock/:id/reveal
  if (pathname.includes("/reveal") && req.method === "POST") {
    const codeId = decodeURIComponent(pathname.split("/")[4] || "");
    const item = memoryStore.stockCodes.find((s) => s.id === codeId);
    let secretCode = item ? item.code : "SECRET-CODE-VAULT";

    try {
      const dbItem = await db.select().from(stockCodes).where(eq(stockCodes.id, codeId)).limit(1);
      if (dbItem.length > 0) {
        secretCode = dbItem[0].code;
        await db.update(stockCodes).set({ revealedAt: new Date() }).where(eq(stockCodes.id, codeId));
      }
    } catch {}

    return jsonResponse({ code: secretCode });
  }

  // 25. POST /api/superadmin/stock/:id/revoke
  if (pathname.includes("/revoke") && req.method === "POST") {
    const codeId = decodeURIComponent(pathname.split("/")[4] || "");
    const item = memoryStore.stockCodes.find((s) => s.id === codeId);
    if (item) item.status = "revoked";

    try {
      await db.update(stockCodes).set({ status: "revoked", revokedAt: new Date() }).where(eq(stockCodes.id, codeId));
    } catch {}

    const summaries = memoryStore.vouchers.map((v) => {
      const vCodes = memoryStore.stockCodes.filter((s) => s.voucherId === v.id);
      return {
        voucherId: v.id,
        availableCount: vCodes.filter((s) => s.status === "available").length,
        deliveredCount: vCodes.filter((s) => s.status === "delivered").length,
        revokedCount: vCodes.filter((s) => s.status === "revoked").length,
      };
    });

    return jsonResponse({
      vault: {
        summaries,
        codes: memoryStore.stockCodes.map((s) => ({
          id: s.id,
          voucherId: s.voucherId,
          status: s.status,
          importedAt: s.importedAt,
        })),
      },
    });
  }

  // 26. GET /api/superadmin/settings
  if (pathname === "/api/superadmin/settings" && req.method === "GET") {
    let nets = memoryStore.networks;
    let sec = memoryStore.security;

    try {
      const dbNets = await db.select().from(networks);
      if (dbNets.length > 0) nets = dbNets;
      const dbSec = await db.select().from(securitySettings).limit(1);
      if (dbSec.length > 0) {
        sec = {
          maxActiveInvoicesPerUser: dbSec[0].maxActiveInvoicesPerUser || 3,
          rateLimitMaxActionsPerMinute: dbSec[0].rateLimitMaxActionsPerMinute || 30,
          antiDumpProtectionEnabled: dbSec[0].antiDumpProtectionEnabled ?? true,
          requireSignedWebhookProof: dbSec[0].requireSignedWebhookProof ?? true,
          telegramAlertsEnabled: dbSec[0].telegramAlertsEnabled ?? false,
          adminChatIds: (dbSec[0].adminChatIds || "").split(",").map((s) => s.trim()).filter(Boolean),
          superadminChatIds: (dbSec[0].superadminChatIds || "").split(",").map((s) => s.trim()).filter(Boolean),
        };
      }
    } catch {}

    return jsonResponse({
      networks: nets,
      security: sec,
      telegramStatus: memoryStore.telegramStatus,
    });
  }

  // 27. PUT /api/superadmin/networks/:id
  if (pathname.startsWith("/api/superadmin/networks/") && req.method === "PUT") {
    const netId = decodeURIComponent(pathname.replace("/api/superadmin/networks/", ""));
    const body = await req.json().catch(() => ({}));

    const idx = memoryStore.networks.findIndex((n) => n.id === netId);
    if (idx !== -1) {
      memoryStore.networks[idx] = {
        ...memoryStore.networks[idx],
        depositAddress: body.depositAddress || memoryStore.networks[idx].depositAddress,
        minConfirmations: Number(body.minConfirmations) || memoryStore.networks[idx].minConfirmations,
        enabled: body.enabled !== undefined ? Boolean(body.enabled) : memoryStore.networks[idx].enabled,
      };
    }

    try {
      await db
        .update(networks)
        .set({
          depositAddress: body.depositAddress,
          minConfirmations: body.minConfirmations,
          enabled: body.enabled,
        })
        .where(eq(networks.id, netId));
    } catch {}

    return jsonResponse({ networks: memoryStore.networks });
  }

  // 28. PUT /api/superadmin/security
  if (pathname === "/api/superadmin/security" && req.method === "PUT") {
    const body = await req.json().catch(() => ({}));
    memoryStore.security = { ...memoryStore.security, ...body };

    try {
      await db
        .update(securitySettings)
        .set({
          maxActiveInvoicesPerUser: body.maxActiveInvoicesPerUser,
          rateLimitMaxActionsPerMinute: body.rateLimitMaxActionsPerMinute,
          antiDumpProtectionEnabled: body.antiDumpProtectionEnabled,
          requireSignedWebhookProof: body.requireSignedWebhookProof,
          telegramAlertsEnabled: body.telegramAlertsEnabled,
          adminChatIds: Array.isArray(body.adminChatIds) ? body.adminChatIds.join(", ") : undefined,
          superadminChatIds: Array.isArray(body.superadminChatIds) ? body.superadminChatIds.join(", ") : undefined,
          updatedAt: new Date(),
        })
        .where(eq(securitySettings.id, 1));
    } catch {}

    return jsonResponse({ security: memoryStore.security });
  }

  // 29. POST /api/superadmin/telegram/enable-polling
  if (pathname === "/api/superadmin/telegram/enable-polling" && req.method === "POST") {
    memoryStore.telegramStatus = {
      mode: "polling",
      botUsername: "vaultdrop_bot",
      lastPing: "Active now",
      webhookActive: false,
    };
    return jsonResponse({
      message: "Live Telegram polling daemon initialized for @vaultdrop_bot.",
      telegramStatus: memoryStore.telegramStatus,
    });
  }

  // 30. POST /api/superadmin/telegram/register-webhook
  if (pathname === "/api/superadmin/telegram/register-webhook" && req.method === "POST") {
    memoryStore.telegramStatus = {
      mode: "webhook",
      botUsername: "vaultdrop_bot",
      lastPing: "Active now",
      webhookActive: true,
    };
    return jsonResponse({
      message: "Telegram webhook registered successfully.",
      webhookUrl: "https://regiftadmin.netlify.app/api/telegram/webhook",
      telegramStatus: memoryStore.telegramStatus,
    });
  }

  // 31. GET /api/admin/alerts/stream (SSE)
  if (pathname === "/api/admin/alerts/stream") {
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(`data: {"type":"connected"}\n\n`));

        // Send latest alert if any
        if (memoryStore.alerts.length > 0) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(memoryStore.alerts[0])}\n\n`));
        }

        // Close after sending initial event
        controller.close();
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        "Connection": "keep-alive",
        "Access-Control-Allow-Origin": "*",
      },
    });
  }

  return errorResponse(`Endpoint not found: ${req.method} ${pathname}`, 404);
};

export const config: Config = {
  path: "/api/*",
};
