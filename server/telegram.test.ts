import test from 'node:test';
import assert from 'node:assert/strict';
import { VaultEngine, createInitialVaultState } from './voucherEngine';
import {
  buildMainTelegramKeyboard,
  escapeTelegramHtml,
  processTelegramWebhookUpdate,
  resolveSafeArtworkPath,
} from './telegram';

test('escapeTelegramHtml safely neutralizes HTML tags and entities', () => {
  assert.equal(escapeTelegramHtml('<script>alert("x")</script> & <b>hi</b>'), '&lt;script&gt;alert("x")&lt;/script&gt; &amp; &lt;b&gt;hi&lt;/b&gt;');
});

test('resolveSafeArtworkPath confines reads strictly to src/assets/images', () => {
  const valid = resolveSafeArtworkPath('/src/assets/images/bot_hero_banner_1795855412203.jpg');
  assert.ok(valid && valid.endsWith('bot_hero_banner_1795855412203.jpg'));

  // Traversal attempts must return null
  assert.equal(resolveSafeArtworkPath('/src/assets/images/../../../package.json'), null);
  assert.equal(resolveSafeArtworkPath('/etc/passwd'), null);
  assert.equal(resolveSafeArtworkPath('https://evil.example/img.jpg'), null);
});

test('buildMainTelegramKeyboard is 100% native Telegram (zero web_app external links) with featured vouchers, categories, profile and AI support', () => {
  const engine = new VaultEngine({ persistPath: null, initialState: createInitialVaultState() });
  const kb = buildMainTelegramKeyboard(engine);
  const flat = kb.flat();

  // Never attach web_app buttons that could trigger external Google/Cloud Run login screens
  const webAppBtn = flat.find((b) => Boolean(b.web_app));
  assert.equal(webAppBtn, undefined);

  const featuredBtn = flat.find((b) => b.callback_data === 'buy:vch_steam_50');
  assert.ok(featuredBtn);

  const catBtn = flat.find((b) => b.callback_data === 'cat:cat_gaming');
  assert.ok(catBtn);

  const profileBtn = flat.find((b) => b.callback_data === 'profile');
  const supportBtn = flat.find((b) => b.callback_data === 'support');
  assert.ok(profileBtn);
  assert.ok(supportBtn);
});

test('processTelegramWebhookUpdate routes /start and greetings directly to the store menu and logs operator alerts', async () => {
  const engine = new VaultEngine({ persistPath: null, initialState: createInitialVaultState() });

  const startRes = await processTelegramWebhookUpdate(engine, {
    message: {
      message_id: 1,
      chat: { id: 991122 },
      from: { id: 991122, username: 'tg_shopper', first_name: 'Sam' },
      text: '/start',
    },
  });
  assert.equal(startRes.handled, true);
  assert.equal(startRes.action, 'store');

  const hiRes = await processTelegramWebhookUpdate(engine, {
    message: {
      message_id: 2,
      chat: { id: 991122 },
      from: { id: 991122, username: 'tg_shopper', first_name: 'Sam' },
      text: 'hello',
    },
  });
  assert.equal(hiRes.handled, true);
  assert.equal(hiRes.action, 'store');

  const alerts = engine.getAlerts('admin');
  assert.equal(alerts[0].username, 'tg_shopper');
  assert.equal(alerts[0].action, 'TG_STORE_OPENED');
});
