import 'dotenv/config';
import fs from 'node:fs';
import express, { type Request, type Response, type NextFunction } from 'express';
import path from 'node:path';
import { VaultEngine } from './server/voucherEngine.ts';
import { handleBotSupportMessage } from './server/aiSupport.ts';
import {
  enableTelegramPolling,
  forwardAlertToTelegramOperators,
  getTelegramConnectionStatus,
  isTelegramConfigured,
  processTelegramWebhookUpdate,
  registerTelegramWebhook,
  startTelegramBotRunner,
  verifyTelegramWebhookHeader,
} from './server/telegram.ts';
import {
  signSessionToken,
  verifySessionToken,
  type SignedSessionPayload,
} from './server/securityGuard.ts';
import { resolveLocalArtworkFile, saveUploadedBannerImage } from './server/mediaStore.ts';
import type {
  AuthStatusResponse,
  CryptoNetworkId,
  PaymentVerificationPayload,
} from './shared/types.ts';

declare global {
  namespace Express {
    interface Request {
      operatorSession?: SignedSessionPayload;
    }
  }
}

const PORT = Number(process.env.PORT) || 3000;
const DATA_PATH = path.resolve(process.cwd(), 'data', 'vaultdrop-state.json');

const engine = new VaultEngine({ persistPath: DATA_PATH });

// Forward live alerts to SSE clients and (when configured) real Telegram operator chats
const sseClients = new Set<Response>();
engine.onAlert((alert) => {
  const payload = `data: ${JSON.stringify(alert)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
  void forwardAlertToTelegramOperators(engine, alert);
});

function extractBearerToken(req: Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return undefined;
}

function requireOperator(allowedRoles: Array<'admin' | 'superadmin'>) {
  return (req: Request, res: Response, next: NextFunction) => {
    const token = extractBearerToken(req);
    const session = verifySessionToken(token);
    if (!session) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }
    if (!allowedRoles.includes(session.role)) {
      res.status(403).json({
        error:
          session.role === 'admin'
            ? 'Superadmin clearance required. Admins cannot access stock vault or crypto treasury settings.'
            : 'Insufficient permissions for this action.',
      });
      return;
    }
    req.operatorSession = session;
    next();
  };
}

async function startServer() {
  const app = express();

  // Serve validated operator-uploaded banner images safely (strict filename allowlist, nosniff)
  app.get('/api/media/:filename', (req, res) => {
    const local = resolveLocalArtworkFile(`/api/media/${req.params.filename}`);
    if (!local) {
      res.status(404).json({ error: 'Image not found.' });
      return;
    }
    res.setHeader('Content-Type', local.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(local.filePath);
  });

  // Scoped 6MB JSON body limit ONLY for authenticated banner image uploads
  app.post(
    '/api/admin/media/upload',
    requireOperator(['admin', 'superadmin']),
    express.json({ limit: '6mb' }),
    (req, res) => {
      const { dataUrl } = req.body ?? {};
      const saved = saveUploadedBannerImage(typeof dataUrl === 'string' ? dataUrl : '');
      if (!saved.ok) {
        res.status(400).json({ error: saved.error });
        return;
      }
      res.json({ ok: true, url: saved.url, filename: saved.filename });
    }
  );

  app.use(express.json({ limit: '1mb' }));

  // =========================================================================
  // Auth & Role Session Endpoints (Bearer Token held strictly in JS memory)
  // =========================================================================

  app.get('/api/auth/status', (req, res) => {
    const credStatus = engine.getCredentialsStatus();
    const session = verifySessionToken(extractBearerToken(req));
    const response: AuthStatusResponse = {
      ...credStatus,
      session: session
        ? { authenticated: true, role: session.role, label: session.label }
        : { authenticated: false, role: null },
    };
    res.json(response);
  });

  app.post('/api/auth/claim', (req, res) => {
    const { adminPasscode, superadminPasscode, signInAs } = req.body ?? {};
    if (typeof adminPasscode !== 'string' || typeof superadminPasscode !== 'string') {
      res.status(400).json({ error: 'Both adminPasscode and superadminPasscode are required.' });
      return;
    }
    const result = engine.claimInitialCredentials(adminPasscode, superadminPasscode);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    const role: 'admin' | 'superadmin' = signInAs === 'admin' ? 'admin' : 'superadmin';
    const label = role === 'superadmin' ? 'Superadmin' : 'Store Admin';
    const token = signSessionToken(role, label);
    res.json({
      ok: true,
      token,
      session: { authenticated: true, role, label },
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const { role, passcode } = req.body ?? {};
    if ((role !== 'admin' && role !== 'superadmin') || typeof passcode !== 'string') {
      res.status(400).json({ error: 'Valid role and passcode are required.' });
      return;
    }
    const ok = engine.verifyRolePasscode(role, passcode);
    if (!ok) {
      res.status(401).json({ error: 'Invalid passcode for selected role.' });
      return;
    }
    const label = role === 'superadmin' ? 'Superadmin' : 'Store Admin';
    const token = signSessionToken(role, label);
    res.json({
      ok: true,
      token,
      session: { authenticated: true, role, label },
    });
  });

  // =========================================================================
  // Public Customer Bot API (Zero Stock-Count or Unredeemed Code Exposure)
  // =========================================================================

  app.get('/api/bot/bootstrap', (_req, res) => {
    res.json({
      menu: engine.getPublicMenu(false),
      networks: engine.getEnabledNetworks(),
      demoCustomers: engine.listDemoCustomers(),
      telegramConfigured: isTelegramConfigured(),
      telegramStatus: getTelegramConnectionStatus(),
    });
  });

  app.post('/api/bot/session', (req, res) => {
    const { tgId, username, displayName } = req.body ?? {};
    if (typeof tgId !== 'string' || !tgId.trim()) {
      res.status(400).json({ error: 'Telegram user ID is required.' });
      return;
    }
    const customer = engine.ensureCustomer(
      tgId.trim().slice(0, 32),
      typeof username === 'string' ? username : `user_${tgId.slice(-4)}`,
      typeof displayName === 'string' ? displayName : 'Telegram User'
    );
    const profile = engine.getCustomerProfile(customer.tgId);
    res.json({
      profile,
      demoCustomers: engine.listDemoCustomers(),
    });
  });

  app.get('/api/bot/profile/:userId', (req, res) => {
    const profile = engine.getCustomerProfile(req.params.userId);
    if (!profile) {
      res.status(404).json({ error: 'Customer profile not found.' });
      return;
    }
    res.json(profile);
  });

  app.post('/api/bot/interact', (req, res) => {
    const { userId, action, summary, detail } = req.body ?? {};
    if (typeof userId !== 'string' || typeof action !== 'string' || typeof summary !== 'string') {
      res.status(400).json({ error: 'Invalid interaction payload.' });
      return;
    }
    const result = engine.recordUserInteraction(
      userId,
      action.slice(0, 64),
      summary.slice(0, 200),
      typeof detail === 'string' ? detail.slice(0, 300) : undefined,
      'interaction',
      'info'
    );
    if (!result.allowed) {
      res.status(429).json({
        error: `Rate limit reached. Please wait ${result.retryAfterSec ?? 30}s.`,
        retryAfterSec: result.retryAfterSec,
      });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/bot/invoices', (req, res) => {
    const { userId, voucherId, network } = req.body ?? {};
    if (typeof userId !== 'string' || typeof voucherId !== 'string' || typeof network !== 'string') {
      res.status(400).json({ error: 'userId, voucherId, and network are required.' });
      return;
    }
    const created = engine.createInvoice(userId, voucherId, network as CryptoNetworkId);
    if (!created.ok) {
      res.status(400).json({ error: created.error });
      return;
    }
    res.json({ ok: true, invoice: created.invoice });
  });

  app.post('/api/bot/invoices/:invoiceId/cancel', (req, res) => {
    const { userId } = req.body ?? {};
    if (typeof userId !== 'string') {
      res.status(400).json({ error: 'userId required.' });
      return;
    }
    const cancelled = engine.cancelPendingInvoice(userId, req.params.invoiceId);
    res.json({ ok: cancelled });
  });

  /**
   * Sandbox helper: generates a server-signed on-chain settlement proof so operators and users
   * can test real confirmed delivery without ever bypassing server HMAC verification.
   */
  app.post('/api/bot/invoices/:invoiceId/demo-settlement', (req, res) => {
    const settlement = engine.buildSignedDemoSettlement(req.params.invoiceId);
    if (!settlement) {
      res.status(404).json({ error: 'Pending invoice not found or already expired.' });
      return;
    }
    res.json({ ok: true, settlement });
  });

  app.post('/api/bot/payments/verify', (req, res) => {
    const { userId, payload } = req.body as {
      userId?: string;
      payload?: PaymentVerificationPayload;
    };
    if (!payload || typeof payload.invoiceId !== 'string') {
      res.status(400).json({ error: 'Invalid verification payload.' });
      return;
    }
    const result = engine.verifyPayment(payload, userId);
    res.status(result.ok ? 200 : 400).json(result);
  });

  /** Direct public blockchain verification — checks user-provided Tx hash live against configured wallet address */
  app.post('/api/bot/payments/verify-onchain', async (req, res) => {
    const { userId, invoiceId, txHash } = req.body ?? {};
    if (typeof invoiceId !== 'string' || typeof txHash !== 'string' || !txHash.trim()) {
      res.status(400).json({ error: 'invoiceId and txHash are required.' });
      return;
    }
    const result = await engine.verifyOnChainDirect(
      invoiceId,
      txHash,
      typeof userId === 'string' ? userId : undefined
    );
    res.status(result.ok ? 200 : 400).json(result);
  });

  /** External crypto payment processor webhook (validates HMAC-SHA256 settlement proof) */
  app.post('/api/payments/webhook', (req, res) => {
    const payload = req.body as PaymentVerificationPayload;
    if (!payload || typeof payload.invoiceId !== 'string') {
      res.status(400).json({ error: 'Malformed payment webhook payload.' });
      return;
    }
    const result = engine.verifyPayment(payload);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/bot/support', async (req, res) => {
    const { userId, message, history } = req.body ?? {};
    if (typeof userId !== 'string' || typeof message !== 'string') {
      res.status(400).json({ error: 'userId and message are required.' });
      return;
    }
    const safeHistory = Array.isArray(history)
      ? history
          .filter(
            (h) =>
              h &&
              (h.role === 'user' || h.role === 'assistant') &&
              typeof h.text === 'string'
          )
          .slice(-6)
      : [];
    const result = await handleBotSupportMessage(engine, userId, message, safeHistory);
    if (!result.ok) {
      res.status(502).json(result);
      return;
    }
    res.json(result);
  });

  // =========================================================================
  // Real Telegram Webhook Endpoint
  // =========================================================================

  app.post('/api/telegram/webhook', async (req, res) => {
    const secretHeader = req.headers['x-telegram-bot-api-secret-token'];
    const tokenValue = Array.isArray(secretHeader) ? secretHeader[0] : secretHeader;
    if (!verifyTelegramWebhookHeader(tokenValue)) {
      res.status(403).json({ error: 'Invalid Telegram webhook secret token.' });
      return;
    }
    const result = await processTelegramWebhookUpdate(engine, req.body ?? {});
    res.json({ ok: true, ...result });
  });

  // =========================================================================
  // Admin + Superadmin Routes (Menu Studio, Customers, Orders, Live Alerts)
  // =========================================================================

  app.get('/api/admin/overview', requireOperator(['admin', 'superadmin']), (req, res) => {
    const role = req.operatorSession!.role;
    res.json({
      ...engine.getAdminDashboardData(role),
      menu: engine.getPublicMenu(true),
    });
  });

  app.get('/api/admin/alerts', requireOperator(['admin', 'superadmin']), (req, res) => {
    res.json({ alerts: engine.getAlerts(req.operatorSession!.role) });
  });

  // Real-time Server-Sent Events stream for Admin & Superadmin alerts (Bearer header auth)
  app.get('/api/admin/alerts/stream', requireOperator(['admin', 'superadmin']), (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(`data: ${JSON.stringify({ type: 'connected' })}\n\n`);
    sseClients.add(res);
    req.on('close', () => {
      sseClients.delete(res);
    });
  });

  app.put('/api/admin/menu/config', requireOperator(['admin', 'superadmin']), (req, res) => {
    const updated = engine.updateMenuConfig(req.operatorSession!.role, req.body ?? {});
    res.json({ ok: true, menu: updated });
  });

  app.post('/api/admin/menu/categories', requireOperator(['admin', 'superadmin']), (req, res) => {
    const { id, label, description, artworkUrl, sortOrder, visible } = req.body ?? {};
    if (typeof label !== 'string' || !label.trim()) {
      res.status(400).json({ error: 'Category label is required.' });
      return;
    }
    const updated = engine.upsertCategory(req.operatorSession!.role, {
      id: typeof id === 'string' ? id : '',
      label,
      description: typeof description === 'string' ? description : '',
      ...(typeof artworkUrl === 'string' && artworkUrl.trim()
        ? { artworkUrl: artworkUrl.trim() }
        : {}),
      sortOrder:
        sortOrder !== undefined && Number.isFinite(Number(sortOrder)) ? Number(sortOrder) : 1,
      visible: visible !== false,
    });
    res.json({ ok: true, menu: updated });
  });

  app.delete(
    '/api/admin/menu/categories/:categoryId',
    requireOperator(['admin', 'superadmin']),
    (req, res) => {
      const result = engine.deleteCategory(req.operatorSession!.role, req.params.categoryId);
      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json({ ok: true, menu: result.menu });
    }
  );

  app.post('/api/admin/menu/vouchers', requireOperator(['admin', 'superadmin']), (req, res) => {
    const body = req.body ?? {};
    if (typeof body.title !== 'string' || !body.title.trim()) {
      res.status(400).json({ error: 'Voucher title is required.' });
      return;
    }
    const updated = engine.upsertVoucher(req.operatorSession!.role, {
      id: typeof body.id === 'string' ? body.id : '',
      categoryId: typeof body.categoryId === 'string' ? body.categoryId : 'cat_gaming',
      title: body.title,
      subtitle: typeof body.subtitle === 'string' ? body.subtitle : '',
      description: typeof body.description === 'string' ? body.description : '',
      priceUsd: Number(body.priceUsd) || 10,
      denominationLabel: typeof body.denominationLabel === 'string' ? body.denominationLabel : `$${body.priceUsd || 10} USD`,
      regionLabel: typeof body.regionLabel === 'string' ? body.regionLabel : 'Global',
      artworkUrl: typeof body.artworkUrl === 'string' ? body.artworkUrl : '',
      featured: Boolean(body.featured),
      active: body.active !== false,
      sortOrder: Number(body.sortOrder) || 99,
    });
    res.json({ ok: true, menu: updated });
  });

  app.delete('/api/admin/menu/vouchers/:voucherId', requireOperator(['admin', 'superadmin']), (req, res) => {
    const updated = engine.deleteVoucher(req.operatorSession!.role, req.params.voucherId);
    res.json({ ok: true, menu: updated });
  });

  // =========================================================================
  // SUPERADMIN-ONLY ROUTES (Stock Vault + Crypto Wallets + Security Rules)
  // =========================================================================

  app.get('/api/superadmin/stock', requireOperator(['superadmin']), (_req, res) => {
    res.json(engine.getSuperadminStockOverview('superadmin'));
  });

  app.post('/api/superadmin/stock/import', requireOperator(['superadmin']), (req, res) => {
    const { voucherId, codes } = req.body ?? {};
    if (typeof voucherId !== 'string' || !Array.isArray(codes)) {
      res.status(400).json({ error: 'voucherId and an array of codes are required.' });
      return;
    }
    try {
      const result = engine.addStockCodes(
        'superadmin',
        voucherId,
        codes.filter((c): c is string => typeof c === 'string')
      );
      res.json({
        ok: true,
        result,
        vault: engine.getSuperadminStockOverview('superadmin'),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Import failed.' });
    }
  });

  app.post('/api/superadmin/stock/:stockId/reveal', requireOperator(['superadmin']), (req, res) => {
    const revealed = engine.revealSingleStockCode('superadmin', req.params.stockId);
    if (!revealed) {
      res.status(404).json({ error: 'Stock record not found.' });
      return;
    }
    res.json({ ok: true, ...revealed });
  });

  app.post('/api/superadmin/stock/:stockId/revoke', requireOperator(['superadmin']), (req, res) => {
    const revoked = engine.revokeStockCode('superadmin', req.params.stockId);
    if (!revoked) {
      res.status(400).json({ error: 'Only available stock codes can be revoked.' });
      return;
    }
    res.json({ ok: true, vault: engine.getSuperadminStockOverview('superadmin') });
  });

  app.get('/api/superadmin/settings', requireOperator(['superadmin']), (_req, res) => {
    res.json({
      networks: engine.getAllNetworksForSuperadmin('superadmin'),
      security: engine.getSecuritySettings('superadmin'),
      telegramConfigured: isTelegramConfigured(),
      telegramStatus: getTelegramConnectionStatus(),
      webhookPath: '/api/telegram/webhook',
    });
  });

  app.put('/api/superadmin/networks/:networkId', requireOperator(['superadmin']), (req, res) => {
    try {
      const networks = engine.updateCryptoNetwork(
        'superadmin',
        req.params.networkId as CryptoNetworkId,
        req.body ?? {}
      );
      res.json({ ok: true, networks });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Update failed.' });
    }
  });

  app.put('/api/superadmin/security', requireOperator(['superadmin']), (req, res) => {
    const security = engine.updateSecuritySettings('superadmin', req.body ?? {});
    res.json({ ok: true, security });
  });

  app.post(
    '/api/superadmin/telegram/enable-polling',
    requireOperator(['superadmin']),
    async (_req, res) => {
      const result = await enableTelegramPolling(engine);
      res.status(result.ok ? 200 : 400).json({
        ...result,
        telegramStatus: getTelegramConnectionStatus(),
      });
    }
  );

  app.post(
    '/api/superadmin/telegram/register-webhook',
    requireOperator(['superadmin']),
    async (req, res) => {
      const forwardedProto = req.headers['x-forwarded-proto'];
      const proto = Array.isArray(forwardedProto)
        ? forwardedProto[0]
        : forwardedProto || req.protocol || 'https';
      const host = req.headers['x-forwarded-host'] || req.headers.host;
      const fallbackUrl = host ? `${proto}://${host}` : '';
      const baseUrl =
        (process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
          ? process.env.APP_URL
          : fallbackUrl) || '';
      const result = await registerTelegramWebhook(baseUrl);
      res.status(result.ok ? 200 : 400).json({
        ...result,
        telegramStatus: getTelegramConnectionStatus(),
      });
    }
  );

  // =========================================================================
  // Vite Dev Middleware / Production Static Serving
  // =========================================================================

  const distDir = path.resolve(process.cwd(), 'dist');
  const useProdStatic =
    process.env.NODE_ENV === 'production' && fs.existsSync(path.join(distDir, 'index.html'));

  if (!useProdStatic) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VaultDrop server running on http://localhost:${PORT}`);
    void startTelegramBotRunner(engine);
  });
}

startServer().catch((err) => {
  console.error('Failed to start VaultDrop server:', err);
  process.exit(1);
});
