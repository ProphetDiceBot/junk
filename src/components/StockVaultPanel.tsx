import { useMemo, useState, type FormEvent } from 'react';
import { Eye, EyeOff, Lock, Plus, ShieldOff } from 'lucide-react';
import { api, ApiError, type SuperadminStockData } from '../lib/api';

interface StockVaultPanelProps {
  token: string;
  vault: SuperadminStockData;
  onVaultUpdated: (vault: SuperadminStockData) => void;
}

export function StockVaultPanel({ token, vault, onVaultUpdated }: StockVaultPanelProps) {
  const [selectedVoucherId, setSelectedVoucherId] = useState<string>(
    vault.summaries[0]?.voucherId || ''
  );
  const [rawInput, setRawInput] = useState('');
  const [importing, setImporting] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(
    null
  );
  const [statusFilter, setStatusFilter] = useState<'all' | 'available' | 'delivered' | 'revoked'>(
    'all'
  );
  const [revealedCodes, setRevealedCodes] = useState<Record<string, string>>({});

  const filteredCodes = useMemo(() => {
    return vault.codes.filter((c) => {
      if (selectedVoucherId && c.voucherId !== selectedVoucherId) return false;
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      return true;
    });
  }, [vault.codes, selectedVoucherId, statusFilter]);

  const totals = useMemo(() => {
    return vault.summaries.reduce(
      (acc, s) => ({
        available: acc.available + s.availableCount,
        delivered: acc.delivered + s.deliveredCount,
        revoked: acc.revoked + s.revokedCount,
      }),
      { available: 0, delivered: 0, revoked: 0 }
    );
  }, [vault.summaries]);

  async function handleImport(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const lines = rawInput
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!selectedVoucherId) {
      setFeedback({ tone: 'error', text: 'Select a target voucher SKU first.' });
      return;
    }
    if (lines.length === 0) {
      setFeedback({ tone: 'error', text: 'Paste at least one unique gift code (8+ characters).' });
      return;
    }

    setImporting(true);
    try {
      const res = await api.importStockCodes(token, selectedVoucherId, lines);
      onVaultUpdated(res.vault);
      setRawInput('');
      setFeedback({
        tone: 'success',
        text: `Imported ${res.result.added} unique code(s). ${res.result.duplicatesSkipped} duplicate(s) and ${res.result.invalidSkipped} invalid entry(s) skipped.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof ApiError ? err.message : 'Stock import failed.',
      });
    } finally {
      setImporting(false);
    }
  }

  async function handleToggleReveal(stockId: string) {
    if (revealedCodes[stockId]) {
      setRevealedCodes((prev) => {
        const next = { ...prev };
        delete next[stockId];
        return next;
      });
      return;
    }
    try {
      const res = await api.revealSingleStockCode(token, stockId);
      setRevealedCodes((prev) => ({ ...prev, [stockId]: res.code }));
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to reveal code.',
      });
    }
  }

  async function handleRevoke(stockId: string) {
    try {
      const res = await api.revokeStockCode(token, stockId);
      onVaultUpdated(res.vault);
      setFeedback({ tone: 'success', text: `Code ${stockId} revoked and removed from sale pool.` });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to revoke code.',
      });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900">
            Superadmin Stock Vault
          </h2>
          <p className="text-xs text-slate-500">
            Exclusive Superadmin inventory control · Bulk export/dump is permanently disabled ·{' '}
            <span className="font-mono tabular-nums text-emerald-700">
              {totals.available} available
            </span>{' '}
            ·{' '}
            <span className="font-mono tabular-nums text-slate-700">
              {totals.delivered} delivered
            </span>
          </p>
        </div>

        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
          <Lock className="h-3.5 w-3.5 text-slate-500" />
          Anti-Dump Vault Active
        </div>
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

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* Left: SKU Stock Summary Table */}
        <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-200 px-4 py-3">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Inventory by Voucher SKU
            </h3>
            <p className="text-[11px] text-slate-500">
              Exact quantities visible to Superadmin only (hidden from customers and Admins)
            </p>
          </div>
          <div className="divide-y divide-slate-100">
            {vault.summaries.map((sku) => {
              const selected = sku.voucherId === selectedVoucherId;
              return (
                <button
                  key={sku.voucherId}
                  type="button"
                  onClick={() => setSelectedVoucherId(sku.voucherId)}
                  className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors ${
                    selected ? 'bg-sky-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0">
                    <span className="block text-xs font-semibold text-slate-900 truncate">
                      {sku.voucherTitle}
                    </span>
                    <span className="block font-mono text-[11px] tabular-nums text-slate-500">
                      ${sku.priceUsd} · {sku.deliveredCount} sold · {sku.revokedCount} revoked
                    </span>
                  </div>
                  <span
                    className={`font-mono text-sm font-semibold tabular-nums shrink-0 ${
                      sku.availableCount === 0
                        ? 'text-red-700'
                        : sku.availableCount <= 2
                          ? 'text-amber-700'
                          : 'text-emerald-700'
                    }`}
                  >
                    {sku.availableCount} left
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Bulk Code Importer + Masked Ledger */}
        <div className="lg:col-span-7 space-y-5">
          <form
            onSubmit={handleImport}
            className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
          >
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Add Unique Gift Codes
              </h3>
              <p className="text-xs text-slate-500">
                Enter one unique gift code per line. Duplicates are automatically rejected to
                prevent double-issuance.
              </p>
            </div>

            <div>
              <label htmlFor="vault-sku-select" className="block text-xs font-medium text-slate-700">
                Target Voucher SKU
              </label>
              <select
                id="vault-sku-select"
                value={selectedVoucherId}
                onChange={(e) => setSelectedVoucherId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none"
              >
                {vault.summaries.map((s) => (
                  <option key={s.voucherId} value={s.voucherId}>
                    {s.voucherTitle} ({s.availableCount} available)
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="vault-codes-textarea" className="block text-xs font-medium text-slate-700">
                Unique Voucher Codes (one per line)
              </label>
              <textarea
                id="vault-codes-textarea"
                rows={4}
                value={rawInput}
                onChange={(e) => setRawInput(e.target.value)}
                placeholder={'STM5-XXXX-YYYY-ZZZZ\nSTM5-AAAA-BBBB-CCCC'}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-sky-600 focus:outline-none"
              />
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={importing}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                {importing ? 'Importing Codes...' : 'Add Codes to Vault'}
              </button>
            </div>
          </form>

          {/* Masked Vault Code Ledger */}
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Vault Ledger (Masked by Default)
              </h3>
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5">
                {(['all', 'available', 'delivered', 'revoked'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium capitalize transition-colors ${
                      statusFilter === st
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-slate-500">
                    <th className="px-4 py-2 font-medium">Code</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 font-medium">Order / Buyer</th>
                    <th className="px-4 py-2 font-medium text-right">Audited Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredCodes.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-8 text-center text-slate-500">
                        No vault entries match this filter.
                      </td>
                    </tr>
                  ) : (
                    filteredCodes.map((rec) => {
                      const plain = revealedCodes[rec.id];
                      return (
                        <tr key={rec.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-2.5 font-mono text-slate-900 whitespace-nowrap">
                            {plain || rec.maskedCode}
                          </td>
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            <span
                              className={
                                rec.status === 'available'
                                  ? 'font-medium text-emerald-700'
                                  : rec.status === 'delivered'
                                    ? 'font-medium text-slate-700'
                                    : 'font-medium text-red-700'
                              }
                            >
                              {rec.status === 'available'
                                ? 'Available'
                                : rec.status === 'delivered'
                                  ? 'Delivered'
                                  : 'Revoked'}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                            {rec.orderId ? `${rec.orderId} · ${rec.deliveredToUserId}` : '—'}
                          </td>
                          <td className="px-4 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void handleToggleReveal(rec.id)}
                                aria-label={
                                  plain
                                    ? `Mask vault code ${rec.id}`
                                    : `Reveal single vault code ${rec.id}`
                                }
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                              >
                                {plain ? (
                                  <>
                                    <EyeOff className="h-3 w-3" />
                                    Mask
                                  </>
                                ) : (
                                  <>
                                    <Eye className="h-3 w-3" />
                                    Reveal
                                  </>
                                )}
                              </button>
                              {rec.status === 'available' ? (
                                <button
                                  type="button"
                                  onClick={() => void handleRevoke(rec.id)}
                                  aria-label={`Revoke code ${rec.id}`}
                                  className="inline-flex items-center gap-1 rounded-md border border-red-200 px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50"
                                >
                                  <ShieldOff className="h-3 w-3" />
                                  Revoke
                                </button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
