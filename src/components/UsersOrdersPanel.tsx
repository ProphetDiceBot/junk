import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { AdminOrderView, TelegramCustomer } from '../../shared/types';

interface UsersOrdersPanelProps {
  customers: TelegramCustomer[];
  orders: AdminOrderView[];
  stats: {
    totalUsers: number;
    totalOrders: number;
    totalRevenueUsd: number;
    securityBlocks: number;
  };
}

export function UsersOrdersPanel({ customers, orders, stats }: UsersOrdersPanelProps) {
  const [tab, setTab] = useState<'customers' | 'orders'>('customers');
  const [search, setSearch] = useState('');

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.username.toLowerCase().includes(q) ||
        c.displayName.toLowerCase().includes(q) ||
        c.tgId.toLowerCase().includes(q)
    );
  }, [customers, search]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return orders;
    return orders.filter(
      (o) =>
        o.id.toLowerCase().includes(q) ||
        o.username.toLowerCase().includes(q) ||
        o.voucherTitle.toLowerCase().includes(q) ||
        o.txHash.toLowerCase().includes(q)
    );
  }, [orders, search]);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-lg font-semibold text-slate-900">
          Remembered Users & Verified Orders
        </h2>
        <p className="text-xs text-slate-500">
          Persistent Telegram user profiles, lifetime purchase history, and masked order receipts.
        </p>
      </div>

      {/* Single-elevation KPI Row with hairline dividers */}
      <div className="grid grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 rounded-xl border border-slate-200 bg-white sm:grid-cols-4">
        <div className="p-4">
          <span className="block text-xs text-slate-500">Remembered Users</span>
          <span className="mt-1 block font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {stats.totalUsers}
          </span>
        </div>
        <div className="p-4">
          <span className="block text-xs text-slate-500">Verified Orders</span>
          <span className="mt-1 block font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {stats.totalOrders}
          </span>
        </div>
        <div className="p-4">
          <span className="block text-xs text-slate-500">Settled Volume</span>
          <span className="mt-1 block font-mono text-2xl font-semibold tabular-nums text-slate-900">
            ${stats.totalRevenueUsd.toFixed(2)}
          </span>
        </div>
        <div className="p-4">
          <span className="block text-xs text-slate-500">Blocked Probes / Frauds</span>
          <span className="mt-1 block font-mono text-2xl font-semibold tabular-nums text-red-700">
            {stats.securityBlocks}
          </span>
        </div>
      </div>

      {/* Tabs + Search */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div role="tablist" className="inline-flex rounded-lg bg-slate-100 p-1 self-start">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'customers'}
            onClick={() => setTab('customers')}
            className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              tab === 'customers'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Telegram Users ({customers.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'orders'}
            onClick={() => setTab('orders')}
            className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              tab === 'orders'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Order History ({orders.length})
          </button>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            aria-label="Search customers or orders"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              tab === 'customers' ? 'Search @username or TG ID...' : 'Search order ID, tx, or SKU...'
            }
            className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-8 pr-3 text-xs text-slate-900 focus:border-sky-600 focus:outline-none"
          />
        </div>
      </div>

      {/* Data Grid */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {tab === 'customers' ? (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-slate-500">
                  <th className="px-4 py-2.5 font-medium">Telegram User</th>
                  <th className="px-4 py-2.5 font-medium">TG ID</th>
                  <th className="px-4 py-2.5 font-medium text-right">Orders</th>
                  <th className="px-4 py-2.5 font-medium text-right">Total Spent</th>
                  <th className="px-4 py-2.5 font-medium text-right">Risk Status</th>
                  <th className="px-4 py-2.5 font-medium text-right">Last Active</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCustomers.map((c) => (
                  <tr key={c.tgId} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <span className="block font-medium text-slate-900">{c.displayName}</span>
                      <span className="font-mono text-[11px] text-slate-500">@{c.username}</span>
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-600">{c.tgId}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900">
                      {c.orderCount}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-medium text-slate-900">
                      ${c.totalSpentUsd.toFixed(2)}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      {c.flagged ? (
                        <span className="font-medium text-red-700">Flagged ({c.riskScore})</span>
                      ) : c.riskScore > 0 ? (
                        <span className="font-medium text-amber-700">Elevated ({c.riskScore})</span>
                      ) : (
                        <span className="text-emerald-700">Normal</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {new Date(c.lastActiveAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-slate-500">
                  <th className="px-4 py-2.5 font-medium">Order ID</th>
                  <th className="px-4 py-2.5 font-medium">Buyer</th>
                  <th className="px-4 py-2.5 font-medium">Voucher</th>
                  <th className="px-4 py-2.5 font-medium">Crypto Settlement</th>
                  <th className="px-4 py-2.5 font-medium">Masked Code</th>
                  <th className="px-4 py-2.5 font-medium text-right">Delivered</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredOrders.map((o) => (
                  <tr key={o.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono font-medium text-slate-900 whitespace-nowrap">
                      {o.id}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-700 whitespace-nowrap">
                      @{o.username}
                    </td>
                    <td className="px-4 py-3 text-slate-900">
                      <span className="block font-medium">{o.voucherTitle}</span>
                      <span className="font-mono text-[11px] tabular-nums text-slate-500">
                        ${o.priceUsd} USD
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="block font-mono tabular-nums text-slate-800">
                        {o.paidAmountFormatted}
                      </span>
                      <span className="font-mono text-[11px] text-slate-400">
                        {o.txHash.slice(0, 14)}…{o.txHash.slice(-6)}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-700 whitespace-nowrap">
                      {o.maskedCode}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {new Date(o.deliveredAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
