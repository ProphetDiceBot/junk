import fs from 'node:fs';
import path from 'node:path';
import type { AdminAlertEvent, CryptoNetworkId } from '../shared/types.ts';
import type { VaultEngine } from './voucherEngine.ts';
import { handleBotSupportMessage } from './aiSupport.ts';
import { timingSafeStringEqual, validateTxHashFormat } from './securityGuard.ts';
import { isValidPublicHttpsImageUrl, resolveLocalArtworkFile } from './mediaStore.ts';

export interface TelegramInlineKeyboardButton {
  text: string;
  callback_data?: string;
  web_app?: { url: string };
}

export interface TelegramWebhookUpdate {
  update_id?: number;
  message?: {
    message_id: number;
    chat: { id: number | string };
    from?: {
      id: number | string;
      username?: string;
      first_name?: string;
      last_name?: string;
    };
    text?: string;
  };
  callback_query?: {
    id: string;
    from: {
      id: number | string;
      username?: string;
      first_name?: string;
      last_name?: string;
    };
    message?: {
      chat: { id: number | string };
      message_id: number;
    };
    data?: string;
  };
}

export interface TelegramConnectionStatus {
  configured: boolean;
  mode: 'polling' | 'webhook' | 'disconnected';
  botUsername: string | null;
  botFirstName: string | null;
  webhookUrl: string | null;
  lastError: string | null;
  miniAppUrl: string | null;
}

const ALLOWED_ARTWORK_DIR = path.resolve(process.cwd(), 'src', 'assets', 'images');

// Track Telegram users currently in AI Support conversation mode
const supportModeUsers = new Set<string>();

// Live polling runtime state
let pollingActive = false;
let pollingTimer: ReturnType<typeof setTimeout> | null = null;
let lastUpdateOffset = 0;
let cachedBotUsername: string | null = null;
let cachedBotFirstName: string | null = null;
let activeMode: 'polling' | 'webhook' | 'disconnected' = 'disconnected';
let activeWebhookUrl: string | null = null;
let lastRuntimeError: string | null = null;

function getBotToken(): string | null {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  return token && token.length > 10 ? token : null;
}

export function isTelegramConfigured(): boolean {
  return Boolean(getBotToken());
}

export function getPublicAppBaseUrl(): string | null {
  const raw = process.env.APP_URL?.trim();
  if (raw && raw !== 'MY_APP_URL' && raw.startsWith('https://')) {
    return raw.replace(/\/+$/, '');
  }
  return null;
}

export function getMiniAppStoreUrl(): string | null {
  // Pure native Telegram bot mode: never route Telegram users to auth-gated web URLs.
  return null;
}

export function escapeTelegramHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function resolveSafeArtworkPath(artworkUrl: string | undefined): string | null {
  const local = resolveLocalArtworkFile(artworkUrl);
  return local ? local.filePath : null;
}

export function verifyTelegramWebhookHeader(headerSecret: string | undefined): boolean {
  const expected = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (!expected) return true;
  if (!headerSecret) return false;
  return timingSafeStringEqual(headerSecret, expected);
}

async function callTelegramApi<T = unknown>(
  method: string,
  body: Record<string, unknown> = {},
  timeoutMs = 10_000
): Promise<{ ok: boolean; result?: T; description?: string }> {
  const token = getBotToken();
  if (!token) return { ok: false, description: 'Bot token not configured' };
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      result?: T;
      description?: string;
    };
    return {
      ok: Boolean(res.ok && data.ok),
      result: data.result,
      description: data.description,
    };
  } catch (err) {
    return {
      ok: false,
      description: err instanceof Error ? err.message : 'Network error calling Telegram API',
    };
  }
}

async function sendTelegramPhotoWithFallback(
  chatId: number | string,
  artworkUrl: string | undefined,
  captionHtml: string,
  inlineKeyboard: TelegramInlineKeyboardButton[][]
): Promise<boolean> {
  const token = getBotToken();
  if (!token) return false;

  const localFile = resolveLocalArtworkFile(artworkUrl);
  if (localFile) {
    try {
      const fileBytes = fs.readFileSync(localFile.filePath);
      const form = new FormData();
      form.append('chat_id', String(chatId));
      form.append('caption', captionHtml.slice(0, 1020));
      form.append('parse_mode', 'HTML');
      form.append('reply_markup', JSON.stringify({ inline_keyboard: inlineKeyboard }));
      form.append(
        'photo',
        new Blob([fileBytes], { type: localFile.contentType }),
        path.basename(localFile.filePath)
      );

      const res = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(12_000),
      });
      if (res.ok) return true;
    } catch {
      // Fall through to HTML message
    }
  } else if (artworkUrl && isValidPublicHttpsImageUrl(artworkUrl.trim())) {
    const remotePhoto = await callTelegramApi('sendPhoto', {
      chat_id: chatId,
      photo: artworkUrl.trim(),
      caption: captionHtml.slice(0, 1020),
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: inlineKeyboard },
    });
    if (remotePhoto.ok) return true;
  }

  const fallback = await callTelegramApi('sendMessage', {
    chat_id: chatId,
    text: captionHtml,
    parse_mode: 'HTML',
    reply_markup: { inline_keyboard: inlineKeyboard },
  });
  return fallback.ok;
}

export function buildMainTelegramKeyboard(
  engine: VaultEngine
): TelegramInlineKeyboardButton[][] {
  const menu = engine.getPublicMenu(false);
  const rows: TelegramInlineKeyboardButton[][] = [];
  const cols = menu.gridColumns;

  // Featured Vouchers quick-buy buttons directly in the native Telegram store
  if (menu.showFeaturedStrip) {
    const featured = menu.vouchers.filter((v) => v.featured).slice(0, 4);
    for (let i = 0; i < featured.length; i += cols) {
      const slice = featured.slice(i, i + cols);
      rows.push(
        slice.map((v) => ({
          text:
            v.availability === 'out_of_stock'
              ? `${v.title} · Sold Out`
              : `${v.title} · $${v.priceUsd}`,
          callback_data: `buy:${v.id}`,
        }))
      );
    }
  }

  // Category Browse Buttons
  for (let i = 0; i < menu.categories.length; i += cols) {
    const slice = menu.categories.slice(i, i + cols);
    rows.push(
      slice.map((cat) => ({
        text: `Browse: ${cat.label}`,
        callback_data: `cat:${cat.id}`,
      }))
    );
  }

  rows.push([
    { text: 'My Profile & History', callback_data: 'profile' },
    { text: 'AI Chat Support', callback_data: 'support' },
  ]);

  return rows;
}

async function sendStoreHomeToTelegram(
  engine: VaultEngine,
  chatId: number | string,
  tgId: string
): Promise<void> {
  const menu = engine.getPublicMenu(false);
  const profile = engine.getCustomerProfile(tgId);
  const orderCount = profile?.customer.orderCount ?? 0;
  const totalSpent = (profile?.customer.totalSpentUsd ?? 0).toFixed(2);
  const displayName = escapeTelegramHtml(profile?.customer.displayName || 'Customer');

  const caption =
    `<b>${escapeTelegramHtml(menu.botName)} — ${escapeTelegramHtml(menu.welcomeTitle)}</b>\n\n` +
    `${escapeTelegramHtml(menu.welcomeSubtitle)}\n\n` +
    `Welcome back, <b>${displayName}</b>\n` +
    `Account History: <code>${orderCount} ${orderCount === 1 ? 'order' : 'orders'} · $${totalSpent} spent</code>\n\n` +
    `Choose a featured voucher or browse a category below:`;

  await sendTelegramPhotoWithFallback(
    chatId,
    menu.heroBannerUrl,
    caption,
    buildMainTelegramKeyboard(engine)
  );
}

export async function forwardAlertToTelegramOperators(
  engine: VaultEngine,
  alert: AdminAlertEvent
): Promise<boolean> {
  if (!isTelegramConfigured()) return false;
  let security;
  try {
    security = engine.getSecuritySettings('superadmin');
  } catch {
    return false;
  }
  if (!security.telegramAlertsEnabled) return false;

  const recipients = Array.from(
    new Set([...security.adminChatIds, ...security.superadminChatIds])
  ).filter(Boolean);

  if (recipients.length === 0) return false;

  const prefix =
    alert.severity === 'critical'
      ? '[SECURITY ALERT]'
      : alert.severity === 'warning'
        ? '[WARNING]'
        : alert.severity === 'success'
          ? '[ORDER CONFIRMED]'
          : '[ACTIVITY]';

  const text = `${prefix} ${alert.summary}${alert.detail ? `\n${alert.detail}` : ''}`;

  let deliveredAny = false;
  for (const chatId of recipients) {
    const res = await callTelegramApi('sendMessage', {
      chat_id: chatId,
      text,
    });
    if (res.ok) deliveredAny = true;
  }
  if (deliveredAny) {
    engine.markAlertForwarded(alert.id);
  }
  return deliveredAny;
}

const STORE_TRIGGER_PATTERN =
  /^(\/(start|menu|shop|store|buy|catalog)|hi|hello|hey|menu|shop|store|start|vouchers?|buy)$/i;

export async function processTelegramWebhookUpdate(
  engine: VaultEngine,
  update: TelegramWebhookUpdate
): Promise<{ handled: boolean; action: string }> {
  if (update.callback_query) {
    const cb = update.callback_query;
    const tgId = `tg_${cb.from.id}`;
    const username = cb.from.username || `user_${cb.from.id}`;
    const displayName =
      [cb.from.first_name, cb.from.last_name].filter(Boolean).join(' ') || username;
    engine.ensureCustomer(tgId, username, displayName);

    const data = cb.data || '';
    const chatId = cb.message?.chat.id;

    engine.recordUserInteraction(
      tgId,
      'TG_CALLBACK',
      `@${username} tapped Telegram button (${data})`,
      undefined,
      'interaction',
      'info'
    );

    if (isTelegramConfigured()) {
      await callTelegramApi('answerCallbackQuery', { callback_query_id: cb.id });
      if (chatId) {
        if (data === 'support') {
          supportModeUsers.add(tgId);
          const menu = engine.getPublicMenu(false);
          await callTelegramApi('sendMessage', {
            chat_id: chatId,
            parse_mode: 'HTML',
            text:
              `<b>${escapeTelegramHtml(menu.botName)} AI Support</b>\n\n` +
              `${escapeTelegramHtml(menu.supportGreeting)}\n\n` +
              `Type your question below anytime, or return to the store menu.`,
            reply_markup: {
              inline_keyboard: [[{ text: 'Back to Store Menu', callback_data: 'home' }]],
            },
          });
        } else if (data === 'profile') {
          supportModeUsers.delete(tgId);
          const profile = engine.getCustomerProfile(tgId);
          const lines = profile
            ? [
                `<b>Your Store Profile</b>`,
                `Handle: <code>@${escapeTelegramHtml(profile.customer.username)}</code>`,
                `Completed Orders: <b>${profile.customer.orderCount}</b> ($${profile.customer.totalSpentUsd.toFixed(2)} USD)`,
                '',
                ...(profile.orders.length === 0
                  ? ['No completed voucher purchases yet.']
                  : [
                      '<b>Delivered Gift Codes:</b>',
                      ...profile.orders
                        .slice(0, 6)
                        .map(
                          (o) =>
                            `• <b>${escapeTelegramHtml(o.voucherTitle)}</b> (${escapeTelegramHtml(o.id)})\n  Code: <code>${escapeTelegramHtml(o.deliveredCode)}</code>`
                        ),
                    ]),
              ]
            : ['Profile not found.'];
          await callTelegramApi('sendMessage', {
            chat_id: chatId,
            parse_mode: 'HTML',
            text: lines.join('\n'),
            reply_markup: {
              inline_keyboard: [
                [{ text: 'Back to Store Menu', callback_data: 'home' }],
                [{ text: 'AI Chat Support', callback_data: 'support' }],
              ],
            },
          });
        } else if (data.startsWith('cat:')) {
          supportModeUsers.delete(tgId);
          const catId = data.slice(4);
          const menu = engine.getPublicMenu(false);
          const category = menu.categories.find((c) => c.id === catId);
          const items = menu.vouchers.filter((v) => v.categoryId === catId);

          const keyboard: TelegramInlineKeyboardButton[][] = items.map((v) => [
            {
              text: `${v.title} — $${v.priceUsd} (${
                v.availability === 'out_of_stock'
                  ? 'Sold Out'
                  : v.availability === 'low_stock'
                    ? 'Limited'
                    : 'Instant'
              })`,
              callback_data: `buy:${v.id}`,
            },
          ]);
          keyboard.push([
            { text: 'Back to Store Menu', callback_data: 'home' },
            { text: 'My Profile', callback_data: 'profile' },
          ]);

          const caption =
            `<b>${escapeTelegramHtml(category?.label || 'Catalog')}</b>\n\n` +
            `${escapeTelegramHtml(category?.description || 'Select a digital voucher below:')}\n\n` +
            `Tap any voucher below to inspect details and pay with crypto:`;
          await sendTelegramPhotoWithFallback(
            chatId,
            category?.artworkUrl || items[0]?.artworkUrl || menu.heroBannerUrl,
            caption,
            keyboard
          );
        } else if (data.startsWith('buy:')) {
          supportModeUsers.delete(tgId);
          const voucherId = data.slice(4);
          const menu = engine.getPublicMenu(false);
          const voucher = menu.vouchers.find((v) => v.id === voucherId);
          if (!voucher || voucher.availability === 'out_of_stock') {
            await callTelegramApi('sendMessage', {
              chat_id: chatId,
              text: 'This voucher is currently sold out. Please select another voucher from the store.',
              reply_markup: { inline_keyboard: buildMainTelegramKeyboard(engine) },
            });
          } else {
            const nets = engine.getEnabledNetworks();
            const keyboard: TelegramInlineKeyboardButton[][] = nets.map((n) => [
              {
                text: `Pay with ${n.label} (~${(voucher.priceUsd / n.usdRate).toFixed(
                  n.usdRate > 1000 ? 6 : 4
                )} ${n.symbol})`,
                callback_data: `pay:${voucher.id}:${n.id}`,
              },
            ]);
            keyboard.push([
              { text: 'Back to Category', callback_data: `cat:${voucher.categoryId}` },
              { text: 'Main Store', callback_data: 'home' },
            ]);
            const availText =
              voucher.availability === 'low_stock' ? 'Limited Stock' : 'Instant Delivery';
            const caption =
              `<b>${escapeTelegramHtml(voucher.title)} — $${voucher.priceUsd} USD</b>\n` +
              `${escapeTelegramHtml(voucher.subtitle)}\n\n` +
              `${escapeTelegramHtml(voucher.description)}\n\n` +
              `Value: ${escapeTelegramHtml(voucher.denominationLabel)} · Region: ${escapeTelegramHtml(voucher.regionLabel)} · ${availText}\n\n` +
              `Choose your crypto network below to generate an instant invoice:`;
            await sendTelegramPhotoWithFallback(chatId, voucher.artworkUrl, caption, keyboard);
          }
        } else if (data.startsWith('pay:')) {
          supportModeUsers.delete(tgId);
          const [, voucherId, networkId] = data.split(':');
          const created = engine.createInvoice(tgId, voucherId, networkId as CryptoNetworkId);
          if (!created.ok || !created.invoice) {
            await callTelegramApi('sendMessage', {
              chat_id: chatId,
              text: created.error || 'Unable to create invoice.',
              reply_markup: { inline_keyboard: buildMainTelegramKeyboard(engine) },
            });
          } else {
            const inv = created.invoice;
            await callTelegramApi('sendMessage', {
              chat_id: chatId,
              parse_mode: 'HTML',
              text:
                `<b>Invoice ${escapeTelegramHtml(inv.id)} — ${escapeTelegramHtml(inv.voucherTitle)}</b>\n\n` +
                `1. Send <b>EXACT</b> amount (tap to copy):\n<code>${escapeTelegramHtml(inv.expectedAmountFormatted)}</code>\n\n` +
                `2. To deposit address (${escapeTelegramHtml(inv.network)}):\n<code>${escapeTelegramHtml(inv.depositAddress)}</code>\n\n` +
                `3. Required confirmations: <b>${inv.minConfirmations}</b>\n\n` +
                `Once sent, reply directly in this chat with your <b>Transaction Hash</b>. We verify on-chain immediately and send your unique gift code right here.`,
              reply_markup: {
                inline_keyboard: [
                  [{ text: 'I Sent Payment (Verify Tx Hash)', callback_data: `txhelp:${inv.id}` }],
                  [
                    { text: 'Cancel Invoice', callback_data: `cancel:${inv.id}` },
                    { text: 'Back to Store Menu', callback_data: 'home' },
                  ],
                ],
              },
            });
          }
        } else if (data.startsWith('txhelp:')) {
          const invoiceId = data.slice(7);
          await callTelegramApi('sendMessage', {
            chat_id: chatId,
            parse_mode: 'HTML',
            text:
              `<b>Verify Payment for Invoice ${escapeTelegramHtml(invoiceId)}</b>\n\n` +
              `Simply paste and send your blockchain <b>Transaction Hash (TxID)</b> as a normal message in this chat.\n\n` +
              `We verify your transfer directly on-chain and deliver your unique gift code immediately.`,
            reply_markup: {
              inline_keyboard: [
                [{ text: 'Cancel Invoice', callback_data: `cancel:${invoiceId}` }],
                [{ text: 'Back to Store Menu', callback_data: 'home' }],
              ],
            },
          });
        } else if (data.startsWith('cancel:')) {
          const invoiceId = data.slice(7);
          engine.cancelPendingInvoice(tgId, invoiceId);
          await callTelegramApi('sendMessage', {
            chat_id: chatId,
            text: `Invoice ${invoiceId} has been cancelled.`,
          });
          await sendStoreHomeToTelegram(engine, chatId, tgId);
        } else {
          supportModeUsers.delete(tgId);
          await sendStoreHomeToTelegram(engine, chatId, tgId);
        }
      }
    }

    return { handled: true, action: `callback:${data}` };
  }

  if (update.message && typeof update.message.text === 'string') {
    const msg = update.message;
    const from = msg.from;
    const tgId = `tg_${from?.id ?? msg.chat.id}`;
    const username = from?.username || `user_${msg.chat.id}`;
    const displayName =
      [from?.first_name, from?.last_name].filter(Boolean).join(' ') || username;
    engine.ensureCustomer(tgId, username, displayName);

    const text = (msg.text || '').trim();

    if (text === '/profile') {
      supportModeUsers.delete(tgId);
      const profile = engine.getCustomerProfile(tgId);
      engine.recordUserInteraction(
        tgId,
        'TG_PROFILE',
        `@${username} opened /profile in Telegram`,
        undefined,
        'interaction',
        'info'
      );
      if (isTelegramConfigured() && profile) {
        const lines = [
          `<b>Your Store Profile</b>`,
          `Handle: <code>@${escapeTelegramHtml(profile.customer.username)}</code>`,
          `Completed Orders: <b>${profile.customer.orderCount}</b> ($${profile.customer.totalSpentUsd.toFixed(2)} USD)`,
          '',
          ...(profile.orders.length === 0
            ? ['No purchases yet.']
            : profile.orders
                .slice(0, 6)
                .map(
                  (o) =>
                    `• <b>${escapeTelegramHtml(o.voucherTitle)}</b> (${escapeTelegramHtml(o.id)})\n  Code: <code>${escapeTelegramHtml(o.deliveredCode)}</code>`
                )),
        ];
        await callTelegramApi('sendMessage', {
          chat_id: msg.chat.id,
          parse_mode: 'HTML',
          text: lines.join('\n'),
          reply_markup: { inline_keyboard: buildMainTelegramKeyboard(engine) },
        });
      }
      return { handled: true, action: 'profile' };
    }

    if (text === '/support') {
      supportModeUsers.add(tgId);
      if (isTelegramConfigured()) {
        const menu = engine.getPublicMenu(false);
        await callTelegramApi('sendMessage', {
          chat_id: msg.chat.id,
          parse_mode: 'HTML',
          text: `<b>${escapeTelegramHtml(menu.botName)} AI Support</b>\n\n${escapeTelegramHtml(menu.supportGreeting)}`,
          reply_markup: {
            inline_keyboard: [[{ text: 'Back to Store Menu', callback_data: 'home' }]],
          },
        });
      }
      return { handled: true, action: 'support' };
    }

    // Open the full visual Store on /start, /store, /menu, or greeting messages when not in support mode
    if (STORE_TRIGGER_PATTERN.test(text)) {
      supportModeUsers.delete(tgId);
      engine.recordUserInteraction(
        tgId,
        'TG_STORE_OPENED',
        `@${username} opened the store in Telegram (${text})`,
        undefined,
        'interaction',
        'info'
      );
      if (isTelegramConfigured()) {
        await sendStoreHomeToTelegram(engine, msg.chat.id, tgId);
      }
      return { handled: true, action: 'store' };
    }

    // Check if the user pasted a blockchain transaction hash for an active pending invoice
    const pendingInvoice = engine.getLatestPendingInvoice(tgId);
    if (pendingInvoice && validateTxHashFormat(pendingInvoice.network, text)) {
      const verified = await engine.verifyOnChainDirect(pendingInvoice.id, text, tgId);
      if (isTelegramConfigured()) {
        const replyHtml =
          verified.ok && verified.order
            ? `<b>Payment Confirmed (${escapeTelegramHtml(verified.explorerName || pendingInvoice.network)})</b>\n\n` +
              `Voucher: <b>${escapeTelegramHtml(verified.order.voucherTitle)}</b>\n` +
              `Order ID: <code>${escapeTelegramHtml(verified.order.id)}</code>\n\n` +
              `Your Unique Gift Code (tap to copy):\n<code>${escapeTelegramHtml(verified.order.deliveredCode)}</code>`
            : `<b>Verification Update (${escapeTelegramHtml(pendingInvoice.id)})</b>\n\n${escapeTelegramHtml(verified.message)}`;
        await callTelegramApi('sendMessage', {
          chat_id: msg.chat.id,
          parse_mode: 'HTML',
          text: replyHtml,
          reply_markup: { inline_keyboard: buildMainTelegramKeyboard(engine) },
        });
      }
      return { handled: true, action: verified.ok ? 'tx_verified' : 'tx_rejected' };
    }

    // Handle AI Support question — and always attach the visual Store keyboard right below!
    const aiRes = await handleBotSupportMessage(engine, tgId, text);
    if (isTelegramConfigured()) {
      const replyText = aiRes.reply || aiRes.error || 'Support is temporarily unavailable.';
      await callTelegramApi('sendMessage', {
        chat_id: msg.chat.id,
        parse_mode: 'HTML',
        text: escapeTelegramHtml(replyText),
        reply_markup: { inline_keyboard: buildMainTelegramKeyboard(engine) },
      });
    }
    return { handled: true, action: 'message' };
  }

  return { handled: false, action: 'ignored' };
}

// =========================================================================
// Bot Commands, Menu Button, Webhook Registration & Live Long Polling
// =========================================================================

async function configureBotProfileInTelegram(): Promise<void> {
  if (!isTelegramConfigured()) return;
  await callTelegramApi('setMyCommands', {
    commands: [
      { command: 'start', description: 'Open the visual digital voucher store' },
      { command: 'store', description: 'Browse featured vouchers & categories' },
      { command: 'profile', description: 'View your profile & delivered gift codes' },
      { command: 'support', description: 'Chat with AI Support' },
    ],
  });

  // Always use native Telegram commands menu button — never redirect users to an external auth-gated web page
  await callTelegramApi('setChatMenuButton', {
    menu_button: {
      type: 'commands',
    },
  });
}

export function stopTelegramPolling(): void {
  pollingActive = false;
  if (pollingTimer) {
    clearTimeout(pollingTimer);
    pollingTimer = null;
  }
}

function scheduleNextPoll(engine: VaultEngine, delayMs: number): void {
  if (!pollingActive) return;
  if (pollingTimer) clearTimeout(pollingTimer);
  pollingTimer = setTimeout(() => {
    void pollTelegramOnce(engine);
  }, delayMs);
}

async function pollTelegramOnce(engine: VaultEngine): Promise<void> {
  if (!pollingActive || !isTelegramConfigured()) return;
  const res = await callTelegramApi<TelegramWebhookUpdate[]>(
    'getUpdates',
    {
      offset: lastUpdateOffset,
      timeout: 15,
      allowed_updates: ['message', 'callback_query'],
    },
    22_000
  );

  if (!pollingActive) return;

  if (res.ok && Array.isArray(res.result)) {
    lastRuntimeError = null;
    for (const upd of res.result) {
      if (typeof upd.update_id === 'number' && upd.update_id >= lastUpdateOffset) {
        lastUpdateOffset = upd.update_id + 1;
      }
      try {
        await processTelegramWebhookUpdate(engine, upd);
      } catch (err) {
        lastRuntimeError = err instanceof Error ? err.message : 'Update processing error';
      }
    }
    scheduleNextPoll(engine, 300);
  } else {
    lastRuntimeError = res.description || 'Polling paused briefly';
    // If another webhook became active (409), stop polling cleanly
    if (res.description && /webhook/i.test(res.description)) {
      stopTelegramPolling();
      activeMode = 'webhook';
      return;
    }
    scheduleNextPoll(engine, 4000);
  }
}

export async function enableTelegramPolling(engine: VaultEngine): Promise<{
  ok: boolean;
  message: string;
}> {
  if (!isTelegramConfigured()) {
    return { ok: false, message: 'TELEGRAM_BOT_TOKEN is not configured in Settings > Secrets.' };
  }
  stopTelegramPolling();
  const del = await callTelegramApi('deleteWebhook', { drop_pending_updates: false });
  if (!del.ok) {
    return {
      ok: false,
      message: del.description || 'Failed to clear existing webhook before starting polling.',
    };
  }
  await configureBotProfileInTelegram();
  activeWebhookUrl = null;
  activeMode = 'polling';
  lastRuntimeError = null;
  pollingActive = true;
  scheduleNextPoll(engine, 250);
  return {
    ok: true,
    message: `Live Bot Polling active${cachedBotUsername ? ` for @${cachedBotUsername}` : ''}. Open Telegram and tap /start to see your store immediately.`,
  };
}

export async function registerTelegramWebhook(appBaseUrl: string): Promise<{
  ok: boolean;
  webhookUrl?: string;
  message: string;
}> {
  const token = getBotToken();
  if (!token) {
    return {
      ok: false,
      message: 'TELEGRAM_BOT_TOKEN is not configured in Settings > Secrets.',
    };
  }
  const cleanBase = appBaseUrl.replace(/\/+$/, '');
  if (!cleanBase.startsWith('https://')) {
    return {
      ok: false,
      message: 'Telegram webhooks require an HTTPS URL (set APP_URL or access over HTTPS).',
    };
  }
  const webhookUrl = `${cleanBase}/api/telegram/webhook`;
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  const body: Record<string, unknown> = { url: webhookUrl };

  if (secret) {
    if (!/^[A-Za-z0-9_-]{1,256}$/.test(secret)) {
      return {
        ok: false,
        message:
          'TELEGRAM_WEBHOOK_SECRET must contain only letters, numbers, underscores, and hyphens (no URLs or slashes).',
      };
    }
    body.secret_token = secret;
  }

  stopTelegramPolling();
  const res = await callTelegramApi('setWebhook', body);
  if (!res.ok) {
    return {
      ok: false,
      webhookUrl,
      message: res.description || 'Failed to register Telegram webhook.',
    };
  }
  await configureBotProfileInTelegram();
  activeMode = 'webhook';
  activeWebhookUrl = webhookUrl;
  lastRuntimeError = null;
  return {
    ok: true,
    webhookUrl,
    message: res.description || 'Telegram webhook registered successfully.',
  };
}

/**
 * Automatically connects the Telegram Bot on server startup.
 * If no healthy webhook is currently delivering updates, automatically starts Live Polling
 * so users messaging the bot on Telegram immediately see the visual store.
 */
export async function startTelegramBotRunner(engine: VaultEngine): Promise<void> {
  if (!isTelegramConfigured()) {
    activeMode = 'disconnected';
    return;
  }

  const me = await callTelegramApi<{ username?: string; first_name?: string }>('getMe');
  if (!me.ok || !me.result) {
    activeMode = 'disconnected';
    lastRuntimeError = me.description || 'Invalid TELEGRAM_BOT_TOKEN';
    return;
  }

  cachedBotUsername = me.result.username || null;
  cachedBotFirstName = me.result.first_name || null;

  await configureBotProfileInTelegram();

  const wh = await callTelegramApi<{
    url?: string;
    last_error_message?: string;
    pending_update_count?: number;
  }>('getWebhookInfo');

  const currentUrl = wh.result?.url?.trim() || '';
  const hasWebhookError = Boolean(wh.result?.last_error_message);

  // If no webhook is registered OR the webhook is failing to deliver (e.g., auth redirect / wrong URL),
  // switch automatically to Live Polling so the Telegram bot works immediately!
  if (!currentUrl || hasWebhookError) {
    await enableTelegramPolling(engine);
  } else {
    activeMode = 'webhook';
    activeWebhookUrl = currentUrl;
    lastRuntimeError = null;
  }
}

export function getTelegramConnectionStatus(): TelegramConnectionStatus {
  return {
    configured: isTelegramConfigured(),
    mode: activeMode,
    botUsername: cachedBotUsername,
    botFirstName: cachedBotFirstName,
    webhookUrl: activeWebhookUrl,
    lastError: lastRuntimeError,
    miniAppUrl: getMiniAppStoreUrl(),
  };
}
