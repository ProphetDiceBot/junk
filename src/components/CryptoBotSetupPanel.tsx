import { useState, type FormEvent } from 'react';
import { Link2, Radio, Save } from 'lucide-react';
import type { CryptoNetworkConfig, SecuritySettings } from '../../shared/types';
import { api, ApiError, type SuperadminSettingsData } from '../lib/api';

interface CryptoBotSetupPanelProps {
  token: string;
  settings: SuperadminSettingsData;
  onSettingsUpdated: (next: SuperadminSettingsData) => void;
}

export function CryptoBotSetupPanel({
  token,
  settings,
  onSettingsUpdated,
}: CryptoBotSetupPanelProps) {
  const [networks, setNetworks] = useState<CryptoNetworkConfig[]>(settings.networks);
  const [security, setSecurity] = useState<SecuritySettings>(settings.security);
  const [adminIdsText, setAdminIdsText] = useState(settings.security.adminChatIds.join(', '));
  const [superadminIdsText, setSuperadminIdsText] = useState(
    settings.security.superadminChatIds.join(', ')
  );
  const [saving, setSaving] = useState(false);
  const [registeringWebhook, setRegisteringWebhook] = useState(false);
  const [enablingPolling, setEnablingPolling] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(
    null
  );

  async function handleEnablePolling() {
    setFeedback(null);
    setEnablingPolling(true);
    try {
      const res = await api.enableTelegramPolling(token);
      if (res.telegramStatus) {
        onSettingsUpdated({ ...settings, telegramStatus: res.telegramStatus });
      }
      setFeedback({
        tone: 'success',
        text: res.message,
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to start live Telegram polling.',
      });
    } finally {
      setEnablingPolling(false);
    }
  }

  async function handleRegisterWebhook() {
    setFeedback(null);
    setRegisteringWebhook(true);
    try {
      const res = await api.registerTelegramWebhook(token);
      if (res.telegramStatus) {
        onSettingsUpdated({ ...settings, telegramStatus: res.telegramStatus });
      }
      setFeedback({
        tone: 'success',
        text: `${res.message}${res.webhookUrl ? ` (${res.webhookUrl})` : ''}`,
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to register Telegram webhook.',
      });
    } finally {
      setRegisteringWebhook(false);
    }
  }

  async function handleSaveNetwork(net: CryptoNetworkConfig) {
    setFeedback(null);
    setSaving(true);
    try {
      const res = await api.updateCryptoNetwork(token, net.id, {
        depositAddress: net.depositAddress,
        minConfirmations: net.minConfirmations,
        enabled: net.enabled,
      });
      setNetworks(res.networks);
      onSettingsUpdated({ ...settings, networks: res.networks });
      setFeedback({ tone: 'success', text: `Saved ${net.label} deposit settings.` });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to save network configuration.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveSecurity(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSaving(true);
    try {
      const res = await api.updateSecuritySettings(token, {
        maxActiveInvoicesPerUser: security.maxActiveInvoicesPerUser,
        rateLimitMaxActionsPerMinute: security.rateLimitMaxActionsPerMinute,
        antiDumpProtectionEnabled: security.antiDumpProtectionEnabled,
        requireSignedWebhookProof: security.requireSignedWebhookProof,
        telegramAlertsEnabled: security.telegramAlertsEnabled,
        adminChatIds: adminIdsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        superadminChatIds: superadminIdsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      });
      setSecurity(res.security);
      onSettingsUpdated({ ...settings, security: res.security });
      setFeedback({
        tone: 'success',
        text: 'Security thresholds and Telegram operator alert recipients updated.',
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to update security rules.',
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-lg font-semibold text-slate-900">
          Crypto Treasury & Bot Security
        </h2>
        <p className="text-xs text-slate-500">
          Superadmin-only configuration for receiving wallets, confirmation thresholds, anti-dump
          rate limits, and live Telegram webhook routing.
        </p>
      </div>

      {feedback ? (
        <div
          role="status"
          className={`rounded-xl border px-4 py-3 text-xs font-medium ${
            feedback.tone === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          {feedback.text}
        </div>
      ) : null}

      {/* Accepted Crypto Wallets */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-6 py-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Your Direct Crypto Wallets
            </h3>
            <span className="text-xs font-medium text-emerald-700">
              Direct On-Chain Verification · No Gateway Account Required
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Save your own wallet addresses below. When a customer sends crypto and pastes their
            transaction hash, VaultDrop verifies the transfer directly on Mempool, Litecoinspace,
            Ethereum RPC, Solana RPC, or TronScan (USDT TRC-20) before releasing a unique code.
          </p>
        </div>

        <div className="divide-y divide-slate-100">
          {networks.map((net) => (
            <div
              key={net.id}
              className="grid grid-cols-1 gap-3 p-4 sm:px-6 lg:grid-cols-12 lg:items-center"
            >
              <div className="lg:col-span-3">
                <span className="block text-xs font-semibold text-slate-900">{net.label}</span>
                <span className="block text-[11px] text-slate-500">{net.networkName}</span>
              </div>

              <div className="lg:col-span-5">
                <label htmlFor={`addr-${net.id}`} className="sr-only">
                  {net.label} deposit address
                </label>
                <input
                  id={`addr-${net.id}`}
                  type="text"
                  value={net.depositAddress}
                  onChange={(e) =>
                    setNetworks((prev) =>
                      prev.map((n) =>
                        n.id === net.id ? { ...n, depositAddress: e.target.value } : n
                      )
                    )
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-sky-600 focus:outline-none"
                />
              </div>

              <div className="lg:col-span-2 flex items-center gap-2">
                <label htmlFor={`conf-${net.id}`} className="text-[11px] text-slate-500 whitespace-nowrap">
                  Min confs
                </label>
                <input
                  id={`conf-${net.id}`}
                  type="number"
                  min={1}
                  max={100}
                  value={net.minConfirmations}
                  onChange={(e) =>
                    setNetworks((prev) =>
                      prev.map((n) =>
                        n.id === net.id
                          ? { ...n, minConfirmations: Number(e.target.value) || 1 }
                          : n
                      )
                    )
                  }
                  className="w-16 rounded-lg border border-slate-300 px-2 py-1.5 font-mono text-xs tabular-nums text-slate-900 focus:border-sky-600 focus:outline-none"
                />
              </div>

              <div className="lg:col-span-2 flex items-center justify-end gap-3">
                <label className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={net.enabled}
                    onChange={(e) =>
                      setNetworks((prev) =>
                        prev.map((n) =>
                          n.id === net.id ? { ...n, enabled: e.target.checked } : n
                        )
                      )
                    }
                    className="h-4 w-4 rounded border-slate-300 text-sky-600"
                  />
                  Enabled
                </label>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveNetwork(net)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap"
                >
                  Save
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Anti-Fraud & Telegram Operator Alert Settings */}
      <form
        onSubmit={handleSaveSecurity}
        className="rounded-xl border border-slate-200 bg-white p-6 space-y-5"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Anti-Fraud Limits & Telegram Bot Connection
            </h3>
            <p className="text-xs text-slate-500">
              Connection mode:{' '}
              <span
                className={
                  settings.telegramStatus?.mode === 'polling' ||
                  settings.telegramStatus?.mode === 'webhook'
                    ? 'text-emerald-700 font-medium'
                    : 'text-slate-600'
                }
              >
                {settings.telegramStatus?.mode === 'polling'
                  ? `Live Polling Active${settings.telegramStatus.botUsername ? ` (@${settings.telegramStatus.botUsername})` : ''}`
                  : settings.telegramStatus?.mode === 'webhook'
                    ? `Webhook Active${settings.telegramStatus.botUsername ? ` (@${settings.telegramStatus.botUsername})` : ''}`
                    : settings.telegramConfigured
                      ? 'Bot Token Configured (Click Live Polling to connect)'
                      : 'Set TELEGRAM_BOT_TOKEN in Secrets to bridge live Telegram chats'}
              </span>
            </p>
            <p className="text-[11px] text-slate-500">
              100% native Telegram experience — customers browse, pay with crypto, receive codes,
              and use AI support directly inside Telegram with zero external login.
            </p>
            {settings.telegramStatus?.lastError ? (
              <p className="text-[11px] text-amber-700">
                Last Telegram API notice: {settings.telegramStatus.lastError}
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={enablingPolling || !settings.telegramConfigured}
              onClick={() => void handleEnablePolling()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap"
            >
              <Radio className="h-3.5 w-3.5" />
              {enablingPolling ? 'Connecting...' : 'Use Live Polling (Instant)'}
            </button>
            <button
              type="button"
              disabled={registeringWebhook || !settings.telegramConfigured}
              onClick={() => void handleRegisterWebhook()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
            >
              <Link2 className="h-3.5 w-3.5" />
              {registeringWebhook ? 'Registering...' : 'Register Webhook'}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              <Save className="h-3.5 w-3.5" />
              Save Policy
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="sec-max-inv" className="block text-xs font-medium text-slate-700">
              Max Concurrent Unpaid Invoices per User
            </label>
            <input
              id="sec-max-inv"
              type="number"
              min={1}
              max={10}
              value={security.maxActiveInvoicesPerUser}
              onChange={(e) =>
                setSecurity({
                  ...security,
                  maxActiveInvoicesPerUser: Number(e.target.value) || 1,
                })
              }
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums text-slate-900 focus:border-sky-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="sec-rate-limit" className="block text-xs font-medium text-slate-700">
              Max Actions per Minute (Anti-Scraping / Anti-Dump)
            </label>
            <input
              id="sec-rate-limit"
              type="number"
              min={5}
              max={120}
              value={security.rateLimitMaxActionsPerMinute}
              onChange={(e) =>
                setSecurity({
                  ...security,
                  rateLimitMaxActionsPerMinute: Number(e.target.value) || 20,
                })
              }
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums text-slate-900 focus:border-sky-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="sec-admin-ids" className="block text-xs font-medium text-slate-700">
              Admin Telegram Chat IDs (comma-separated)
            </label>
            <input
              id="sec-admin-ids"
              type="text"
              value={adminIdsText}
              onChange={(e) => setAdminIdsText(e.target.value)}
              placeholder="e.g. 582910441, 902114552"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-sky-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="sec-super-ids" className="block text-xs font-medium text-slate-700">
              Superadmin Telegram Chat IDs (comma-separated)
            </label>
            <input
              id="sec-super-ids"
              type="text"
              value={superadminIdsText}
              onChange={(e) => setSuperadminIdsText(e.target.value)}
              placeholder="e.g. 104928110"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-sky-600 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-6 pt-1">
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={security.requireSignedWebhookProof}
              onChange={(e) =>
                setSecurity({ ...security, requireSignedWebhookProof: e.target.checked })
              }
              className="h-4 w-4 rounded border-slate-300 text-sky-600"
            />
            Require HMAC-SHA256 Settlement Proof
          </label>
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={security.antiDumpProtectionEnabled}
              onChange={(e) =>
                setSecurity({ ...security, antiDumpProtectionEnabled: e.target.checked })
              }
              className="h-4 w-4 rounded border-slate-300 text-sky-600"
            />
            Anti-Dump & Prompt-Injection Guard
          </label>
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={security.telegramAlertsEnabled}
              onChange={(e) =>
                setSecurity({ ...security, telegramAlertsEnabled: e.target.checked })
              }
              className="h-4 w-4 rounded border-slate-300 text-sky-600"
            />
            Forward Alerts to Telegram Operators
          </label>
        </div>
      </form>
    </div>
  );
}
