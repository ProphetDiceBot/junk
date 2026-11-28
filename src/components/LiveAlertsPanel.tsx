import { useMemo, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import type { AdminAlertEvent, AlertCategory } from '../../shared/types';

interface LiveAlertsPanelProps {
  alerts: AdminAlertEvent[];
  loading: boolean;
  onRefresh: () => Promise<void>;
}

const FILTER_OPTIONS: Array<{ id: 'all' | AlertCategory; label: string }> = [
  { id: 'all', label: 'All Events' },
  { id: 'message', label: 'User Messages' },
  { id: 'interaction', label: 'Menu Interactions' },
  { id: 'purchase', label: 'Purchases' },
  { id: 'security', label: 'Security Alerts' },
];

function severityLabel(severity: AdminAlertEvent['severity']): {
  label: string;
  className: string;
} {
  switch (severity) {
    case 'critical':
      return { label: 'Critical', className: 'text-red-700 font-semibold' };
    case 'warning':
      return { label: 'Warning', className: 'text-amber-700 font-semibold' };
    case 'success':
      return { label: 'Confirmed', className: 'text-emerald-700 font-semibold' };
    default:
      return { label: 'Activity', className: 'text-slate-600 font-medium' };
  }
}

export function LiveAlertsPanel({ alerts, loading, onRefresh }: LiveAlertsPanelProps) {
  const [filter, setFilter] = useState<'all' | AlertCategory>('all');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return alerts.filter((a) => {
      if (filter !== 'all' && a.category !== filter) return false;
      if (!q) return true;
      return (
        a.summary.toLowerCase().includes(q) ||
        a.username.toLowerCase().includes(q) ||
        a.action.toLowerCase().includes(q) ||
        (a.detail && a.detail.toLowerCase().includes(q))
      );
    });
  }, [alerts, filter, query]);

  const securityCount = useMemo(
    () => alerts.filter((a) => a.category === 'security').length,
    [alerts]
  );

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900">
            Admin & Superadmin Alert Stream
          </h2>
          <p className="text-xs text-slate-500">
            Real-time audit of every user button tap, chat message, purchase, and blocked attack ·{' '}
            <span className="font-mono tabular-nums text-slate-700">{alerts.length} total</span> ·{' '}
            <span className="font-mono tabular-nums text-red-700">
              {securityCount} security alerts
            </span>
          </p>
        </div>

        <button
          type="button"
          onClick={() => void onRefresh()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap self-start sm:self-auto"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Feed
        </button>
      </div>

      {/* Filter Bar & Search */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div
          role="tablist"
          aria-label="Filter alert events"
          className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1"
        >
          {FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              role="tab"
              aria-selected={filter === opt.id}
              onClick={() => setFilter(opt.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                filter === opt.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            aria-label="Search alerts by username or event"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by @user or event..."
            className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-8 pr-3 text-xs text-slate-900 focus:border-sky-600 focus:outline-none"
          />
        </div>
      </div>

      {/* High-Density Alert Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {filtered.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-medium text-slate-900">No matching alert events</p>
            <p className="mt-1 text-xs text-slate-500">
              Interact with the Live Telegram Bot or send an AI support message to see events stream
              here in real time.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-slate-500">
                  <th className="px-4 py-2.5 font-medium">Time</th>
                  <th className="px-4 py-2.5 font-medium">Level</th>
                  <th className="px-4 py-2.5 font-medium">User</th>
                  <th className="px-4 py-2.5 font-medium">Event & Message</th>
                  <th className="px-4 py-2.5 font-medium text-right">Notified</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((evt) => {
                  const sev = severityLabel(evt.severity);
                  return (
                    <tr key={evt.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-4 py-3 font-mono tabular-nums text-slate-500 whitespace-nowrap align-top">
                        {new Date(evt.timestamp).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap align-top">
                        <span className={sev.className}>{sev.label}</span>
                        <span className="block text-[11px] text-slate-400">{evt.category}</span>
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-800 whitespace-nowrap align-top">
                        @{evt.username}
                      </td>
                      <td className="px-4 py-3 align-top">
                        <p className="font-medium text-slate-900">{evt.summary}</p>
                        {evt.detail ? (
                          <p className="mt-0.5 text-slate-500 leading-relaxed">{evt.detail}</p>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-500 whitespace-nowrap align-top">
                        <span>Admin · Superadmin</span>
                        {evt.forwardedToTelegram ? (
                          <span className="block text-[11px] text-emerald-700">
                            Telegram Delivered
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
