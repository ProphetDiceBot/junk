import { useState, type FormEvent } from 'react';
import { KeyRound, Lock, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { AuthStatusResponse } from '../../shared/types';
import { api, ApiError } from '../lib/api';

interface OperatorAuthGateProps {
  requiredRole: 'admin' | 'superadmin';
  authStatus: AuthStatusResponse | null;
  currentRole: 'admin' | 'superadmin' | null;
  onAuthenticated: (token: string, role: 'admin' | 'superadmin', label: string) => void;
  onStatusRefresh: () => Promise<void>;
}

export function OperatorAuthGate({
  requiredRole,
  authStatus,
  currentRole,
  onAuthenticated,
  onStatusRefresh,
}: OperatorAuthGateProps) {
  const [selectedRole, setSelectedRole] = useState<'admin' | 'superadmin'>(requiredRole);
  const [passcode, setPasscode] = useState('');
  const [adminSetupCode, setAdminSetupCode] = useState('');
  const [superadminSetupCode, setSuperadminSetupCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const needsFirstRunClaim =
    authStatus !== null &&
    !authStatus.claimed &&
    !authStatus.hasEnvAdminPasscode &&
    !authStatus.hasEnvSuperadminPasscode;

  // Logged in as Admin trying to open a Superadmin-only view
  const isInsufficientClearance = currentRole === 'admin' && requiredRole === 'superadmin';

  async function handleClaimSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (adminSetupCode.trim().length < 6 || superadminSetupCode.trim().length < 6) {
      setError('Enter at least 6 characters for both Admin and Superadmin passcodes.');
      return;
    }
    if (adminSetupCode.trim() === superadminSetupCode.trim()) {
      setError('Admin and Superadmin passcodes must be distinct to enforce stock vault separation.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.claimCredentials({
        adminPasscode: adminSetupCode.trim(),
        superadminPasscode: superadminSetupCode.trim(),
        signInAs: selectedRole,
      });
      await onStatusRefresh();
      onAuthenticated(res.token, res.session.role, res.session.label);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save initial credentials.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLoginSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!passcode.trim()) {
      setError('Enter your operator passcode.');
      return;
    }
    setSubmitting(true);
    try {
      const roleToUse = isInsufficientClearance ? 'superadmin' : selectedRole;
      const res = await api.loginOperator({
        role: roleToUse,
        passcode: passcode.trim(),
      });
      setPasscode('');
      onAuthenticated(res.token, res.session.role, res.session.label);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  }

  if (needsFirstRunClaim) {
    return (
      <div className="mx-auto max-w-lg py-10">
        <div className="rounded-xl border border-slate-200 bg-white p-8">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-900 text-white">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900">
                First-Run Operator Setup
              </h2>
              <p className="text-xs text-slate-500">
                One-time credential claim · Stored hashed on the server
              </p>
            </div>
          </div>

          <p className="mt-4 text-sm leading-relaxed text-slate-600">
            Create separate passcodes for <strong className="font-medium text-slate-900">Admin</strong>{' '}
            (menu customization, users, live alerts) and{' '}
            <strong className="font-medium text-slate-900">Superadmin</strong> (exclusive access to the
            encrypted Stock Vault and crypto treasury).
          </p>

          <form onSubmit={handleClaimSubmit} className="mt-6 space-y-4">
            <div>
              <label
                htmlFor="setup-admin-passcode"
                className="block text-xs font-medium text-slate-700"
              >
                Admin Passcode (Menu & Alerts only)
              </label>
              <input
                id="setup-admin-passcode"
                type="password"
                value={adminSetupCode}
                onChange={(e) => setAdminSetupCode(e.target.value)}
                placeholder="Minimum 6 characters"
                autoComplete="new-password"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
              />
            </div>

            <div>
              <label
                htmlFor="setup-superadmin-passcode"
                className="block text-xs font-medium text-slate-700"
              >
                Superadmin Passcode (Includes Stock Vault & Wallets)
              </label>
              <input
                id="setup-superadmin-passcode"
                type="password"
                value={superadminSetupCode}
                onChange={(e) => setSuperadminSetupCode(e.target.value)}
                placeholder="Must differ from Admin passcode"
                autoComplete="new-password"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
              />
            </div>

            <div>
              <span className="block text-xs font-medium text-slate-700">Sign in immediately as</span>
              <div className="mt-1.5 grid grid-cols-2 gap-2 rounded-lg bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setSelectedRole('admin')}
                  className={`rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                    selectedRole === 'admin'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Store Admin
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedRole('superadmin')}
                  className={`rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                    selectedRole === 'superadmin'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Superadmin
                </button>
              </div>
            </div>

            {error ? (
              <p role="alert" className="text-xs font-medium text-red-600">
                {error}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
            >
              {submitting ? 'Securing Credentials...' : 'Save Passcodes & Sign In'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-lg py-10">
      <div className="rounded-xl border border-slate-200 bg-white p-8">
        <div className="flex items-center gap-3">
          <div
            className={`flex h-10 w-10 items-center justify-center rounded-lg ${
              isInsufficientClearance ? 'bg-red-50 text-red-700' : 'bg-slate-900 text-white'
            }`}
          >
            {isInsufficientClearance ? (
              <ShieldAlert className="h-5 w-5" />
            ) : (
              <Lock className="h-5 w-5" />
            )}
          </div>
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              {isInsufficientClearance ? 'Superadmin Clearance Required' : 'Operator Sign In'}
            </h2>
            <p className="text-xs text-slate-500">
              {isInsufficientClearance
                ? 'Active session: Store Admin · Stock Vault is blocked by server RBAC'
                : 'Server-verified Bearer session'}
            </p>
          </div>
        </div>

        <p className="mt-4 text-sm leading-relaxed text-slate-600">
          {isInsufficientClearance
            ? 'Store Admins can customize menus and monitor live alerts, but cannot view, upload, or dump voucher stock codes. Authenticate with Superadmin credentials to unlock the Stock Vault.'
            : requiredRole === 'superadmin'
              ? 'This section manages encrypted gift code inventory and crypto deposit wallets. Sign in with your Superadmin passcode.'
              : 'Sign in as Store Admin or Superadmin to customize the bot menu, review customer history, and monitor real-time interaction alerts.'}
        </p>

        <form onSubmit={handleLoginSubmit} className="mt-6 space-y-4">
          {!isInsufficientClearance ? (
            <div>
              <span className="block text-xs font-medium text-slate-700">Role</span>
              <div className="mt-1.5 grid grid-cols-2 gap-2 rounded-lg bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setSelectedRole('admin')}
                  disabled={requiredRole === 'superadmin'}
                  className={`rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-45 ${
                    selectedRole === 'admin'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Store Admin
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedRole('superadmin')}
                  className={`rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                    selectedRole === 'superadmin'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Superadmin
                </button>
              </div>
            </div>
          ) : null}

          <div>
            <label htmlFor="operator-passcode" className="block text-xs font-medium text-slate-700">
              {isInsufficientClearance || selectedRole === 'superadmin'
                ? 'Superadmin Passcode'
                : 'Admin Passcode'}
            </label>
            <div className="relative mt-1.5">
              <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="operator-passcode"
                type="password"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="Enter passcode"
                autoComplete="current-password"
                className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-9 pr-3.5 text-sm text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
              />
            </div>
          </div>

          {error ? (
            <p role="alert" className="text-xs font-medium text-red-600">
              {error}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
          >
            {submitting
              ? 'Verifying...'
              : isInsufficientClearance || selectedRole === 'superadmin'
                ? 'Unlock as Superadmin'
                : 'Sign In as Store Admin'}
          </button>
        </form>
      </div>
    </div>
  );
}
