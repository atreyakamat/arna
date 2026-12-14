import React, { useState } from 'react';
import { KeyRound, Lock, LogIn, ShieldCheck } from 'lucide-react';
import { api, setClientAuthContext } from '../lib/apiClient';

interface LoginViewProps {
  bootstrapRequired: boolean;
  mustChangePasswordOnly?: boolean;
  activeUserName?: string;
  onAuthenticated: () => Promise<void>;
  onLogout?: () => Promise<void>;
}

export function LoginView({
  bootstrapRequired,
  mustChangePasswordOnly = false,
  activeUserName,
  onAuthenticated,
  onLogout,
}: LoginViewProps) {
  const [mode, setMode] = useState<'login' | 'reset'>('login');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState('arpan');
  const [email, setEmail] = useState('arpan@morii.local');

  const [resetToken, setResetToken] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.bootstrapManagement({
        username: username.trim() || undefined,
        email: email.trim() || undefined,
        password,
      });
      setClientAuthContext({ csrfToken: res.csrfToken, demoAuthEnabled: false });
      await onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Initial setup failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      const res = await api.login(identifier.trim(), password);
      setClientAuthContext({ csrfToken: res.csrfToken, demoAuthEnabled: false });
      await onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      await api.changePassword(currentPassword, newPassword);
      await onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to change password.');
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      await api.completePasswordReset(resetToken.trim(), newPassword);
      setInfo('Password updated. You can now sign in with your new password.');
      setMode('login');
      setResetToken('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid or expired reset token.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F8FA] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white border border-[#E4E4E7] rounded-xl shadow-xs p-6 space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-[#2D6A4F] text-white flex items-center justify-center text-sm font-bold">
            M
          </div>
          <div>
            <h1 className="text-base font-semibold text-[#1C1E21]">MORII Operations</h1>
            <p className="text-xs text-[#5F6670]">
              {mustChangePasswordOnly
                ? 'Password update required before continuing'
                : bootstrapRequired
                ? 'Initial Management Account Setup'
                : 'Sign in with your individual staff account'}
            </p>
          </div>
        </div>

        {error && (
          <div className="p-3 bg-rose-50 border border-rose-200 rounded-md text-xs text-rose-800">
            {error}
          </div>
        )}
        {info && (
          <div className="p-3 bg-[#EDF4F0] border border-[#C5DDD0] rounded-md text-xs text-[#1F4E38]">
            {info}
          </div>
        )}

        {mustChangePasswordOnly ? (
          <form onSubmit={handleChangePassword} className="space-y-3.5">
            <p className="text-xs text-[#5F6670]">
              Signed in as <strong className="text-[#1C1E21]">{activeUserName}</strong>. Set a new personal password to continue.
            </p>
            <div>
              <label className="block text-xs font-medium text-[#1C1E21] mb-1">Current Password</label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E4E4E7] rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#1C1E21] mb-1">New Password (min 8 chars)</label>
              <input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E4E4E7] rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#1C1E21] mb-1">Confirm New Password</label>
              <input
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E4E4E7] rounded-md"
              />
            </div>
            <div className="flex items-center justify-between gap-2 pt-1">
              {onLogout && (
                <button
                  type="button"
                  onClick={onLogout}
                  className="px-3 py-2 text-xs font-medium text-[#5F6670] hover:text-[#1C1E21]"
                >
                  Sign Out
                </button>
              )}
              <button
                type="submit"
                disabled={busy}
                className="ml-auto inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#2D6A4F] rounded-md hover:bg-[#23533D] disabled:opacity-50"
              >
                <KeyRound className="w-3.5 h-3.5" />
                {busy ? 'Updating...' : 'Update Password'}
              </button>
            </div>
          </form>
        ) : bootstrapRequired ? (
          <form onSubmit={handleBootstrap} className="space-y-3.5">
            <div className="p-2.5 bg-zinc-50 border border-[#E4E4E7] rounded-md text-[11px] text-[#5F6670]">
              No management password is configured yet. Set the initial Management password for{' '}
              <strong className="text-[#1C1E21]">Arpan</strong> to unlock the system.
            </div>
            <div>
              <label className="block text-xs font-medium text-[#1C1E21] mb-1">Username</label>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E4E4E7] rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#1C1E21] mb-1">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E4E4E7] rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#1C1E21] mb-1">Management Password (min 8 chars)</label>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E4E4E7] rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#1C1E21] mb-1">Confirm Password</label>
              <input
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E4E4E7] rounded-md"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#2D6A4F] rounded-md hover:bg-[#23533D] disabled:opacity-50"
            >
              <ShieldCheck className="w-4 h-4" />
              {busy ? 'Creating Account...' : 'Complete Management Setup'}
            </button>
          </form>
        ) : mode === 'login' ? (
          <form onSubmit={handleLogin} className="space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-[#1C1E21] mb-1">Username or Email</label>
              <input
                type="text"
                required
                autoComplete="username"
                placeholder="e.g. arpan or arpan@morii.local"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E4E4E7] rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#1C1E21] mb-1">Password</label>
              <input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E4E4E7] rounded-md"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#2D6A4F] rounded-md hover:bg-[#23533D] disabled:opacity-50"
            >
              <LogIn className="w-4 h-4" />
              {busy ? 'Signing in...' : 'Sign In'}
            </button>
            <div className="pt-1 text-center">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setInfo(null);
                  setMode('reset');
                }}
                className="text-xs text-[#2D6A4F] hover:underline"
              >
                Have a one-time password reset token?
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleCompleteReset} className="space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-[#1C1E21] mb-1">One-Time Reset Token</label>
              <input
                type="text"
                required
                placeholder="Paste token from Management"
                value={resetToken}
                onChange={(e) => setResetToken(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E4E4E7] rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#1C1E21] mb-1">New Password (min 8 chars)</label>
              <input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E4E4E7] rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#1C1E21] mb-1">Confirm New Password</label>
              <input
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E4E4E7] rounded-md"
              />
            </div>
            <div className="flex items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setMode('login');
                }}
                className="text-xs text-[#5F6670] hover:text-[#1C1E21]"
              >
                Back to Sign In
              </button>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#2D6A4F] rounded-md hover:bg-[#23533D] disabled:opacity-50"
              >
                <Lock className="w-3.5 h-3.5" />
                {busy ? 'Resetting...' : 'Reset Password'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
