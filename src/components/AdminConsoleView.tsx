import { useCallback, useEffect, useState } from 'react';
import { Lock, LogOut, Plus, RefreshCw, Shield, Sliders } from 'lucide-react';
import type { NetworkId, ValidatorInfo } from '../shared/nebulaTypes';
import type { InspectorTarget } from './EntityInspector';
import { truncateHex } from '../utils/format';

interface AdminAuthStatus {
  configuredViaEnv: boolean;
  claimed: boolean;
  needsClaim: boolean;
  authenticated: boolean;
}

interface AdminSnapshot {
  network: NetworkId;
  epoch: number;
  referenceGasPrice: number;
  faucetAvailable: boolean;
  safeMode: boolean;
  systemStateObjectId: string;
  validators: ValidatorInfo[];
  supply: {
    maxSupplyNeb: number;
    currentSupplyNeb: number;
    totalSupplyNeb: number;
    totalMintedNeb: number;
    totalBurnedNeb: number;
  };
  treasury: {
    label: string;
    address: string;
    balanceNeb: number;
  } | null;
}

interface AdminConsoleViewProps {
  network: NetworkId;
  adminToken: string | null;
  onSetAdminToken: (token: string | null) => void;
  onNetworkMutated: () => Promise<void>;
  onInspect: (target: InspectorTarget) => void;
}

export function AdminConsoleView({
  network,
  adminToken,
  onSetAdminToken,
  onNetworkMutated,
  onInspect,
}: AdminConsoleViewProps) {
  const [authStatus, setAuthStatus] = useState<AdminAuthStatus | null>(null);
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const [snapshot, setSnapshot] = useState<AdminSnapshot | null>(null);
  const [gasInput, setGasInput] = useState('750');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);

  const [valName, setValName] = useState('');
  const [valStake, setValStake] = useState('5000000');
  const [valComm, setValComm] = useState('3.0');
  const [valGasQuote, setValGasQuote] = useState('750');

  const [mintRecipient, setMintRecipient] = useState('');
  const [mintAmount, setMintAmount] = useState('1000');
  const [burnAmount, setBurnAmount] = useState('500');
  const [maxSupplyInput, setMaxSupplyInput] = useState('10000000000');

  const fetchAuthStatus = useCallback(async () => {
    const res = await fetch('/api/admin/status', {
      headers: adminToken ? { Authorization: `Bearer ${adminToken}` } : {},
    });
    if (res.ok) {
      const data = (await res.json()) as AdminAuthStatus;
      setAuthStatus(data);
      if (adminToken && !data.authenticated) {
        onSetAdminToken(null);
      }
    }
  }, [adminToken, onSetAdminToken]);

  const fetchSnapshot = useCallback(async () => {
    if (!adminToken) return;
    const res = await fetch(`/api/admin/${network}/snapshot`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    if (res.status === 401) {
      onSetAdminToken(null);
      return;
    }
    if (res.ok) {
      const data = (await res.json()) as AdminSnapshot;
      setSnapshot(data);
      setGasInput(String(data.referenceGasPrice));
      setMaxSupplyInput(String(data.supply.maxSupplyNeb));
      if (data.treasury?.address) {
        setMintRecipient((prev) => prev || data.treasury!.address);
      }
    }
  }, [adminToken, network, onSetAdminToken]);

  useEffect(() => {
    fetchAuthStatus();
  }, [fetchAuthStatus]);

  useEffect(() => {
    if (adminToken) {
      fetchSnapshot();
    } else {
      setSnapshot(null);
    }
  }, [adminToken, network, fetchSnapshot]);

  const handleClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (passcode.trim().length < 6) {
      setAuthError('Admin passcode must be at least 6 characters.');
      return;
    }
    if (passcode !== confirmPasscode) {
      setAuthError('Passcodes do not match.');
      return;
    }
    setAuthBusy(true);
    try {
      const res = await fetch('/api/admin/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to claim admin access.');
      onSetAdminToken(data.token);
      setAuthStatus(data.status);
      setPasscode('');
      setConfirmPasscode('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Claim failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthBusy(true);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Invalid admin passcode.');
      onSetAdminToken(data.token);
      setAuthStatus(data.status);
      setPasscode('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Login failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    if (adminToken) {
      await fetch('/api/admin/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
    }
    onSetAdminToken(null);
    setSnapshot(null);
    fetchAuthStatus();
  };

  const runAdminAction = async (
    url: string,
    body: Record<string, unknown>,
    successLabel: string
  ) => {
    if (!adminToken) return;
    setActionBusy(true);
    setActionErr(null);
    setActionMsg(null);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (res.status === 401) {
        onSetAdminToken(null);
        throw new Error('Admin session expired. Please sign in again.');
      }
      if (!res.ok) {
        throw new Error(data.error || 'Admin operation failed.');
      }
      setSnapshot(data as AdminSnapshot);
      setActionMsg(successLabel);
      await onNetworkMutated();
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Admin operation failed.');
    } finally {
      setActionBusy(false);
    }
  };

  if (!adminToken || !authStatus?.authenticated) {
    const needsClaim = authStatus?.needsClaim ?? false;
    return (
      <div className="max-w-lg mx-auto mt-8">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
          <div className="flex items-center gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div className="p-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
              <Lock className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {needsClaim ? 'Claim Protocol Admin Access' : 'Nebula Admin Sign-In'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {needsClaim
                  ? 'Set the initial server-hashed admin passcode to manage epochs, validators, gas prices, and Devnet resets.'
                  : authStatus?.configuredViaEnv
                    ? 'Verified against the server NEBULA_ADMIN_PASSCODE secret.'
                    : 'Enter your claimed admin passcode to unlock protocol governance controls.'}
              </p>
            </div>
          </div>

          <form onSubmit={needsClaim ? handleClaim : handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                {needsClaim ? 'New Admin Passcode (min 6 characters)' : 'Admin Passcode'}
              </label>
              <input
                type="password"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="Enter passcode..."
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>

            {needsClaim && (
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Confirm Admin Passcode
                </label>
                <input
                  type="password"
                  value={confirmPasscode}
                  onChange={(e) => setConfirmPasscode(e.target.value)}
                  placeholder="Confirm passcode..."
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>
            )}

            {authError && (
              <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
                {authError}
              </div>
            )}

            <button
              type="submit"
              disabled={authBusy}
              className="w-full py-2.5 text-xs font-medium bg-sky-600 text-white rounded-lg hover:bg-sky-700 transition-colors cursor-pointer disabled:opacity-50"
            >
              {authBusy
                ? 'Verifying...'
                : needsClaim
                  ? 'Claim Admin Ownership'
                  : 'Sign In as Admin'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-4">
        <div className="flex items-center gap-3">
          <Shield className="w-4 h-4 text-sky-600 dark:text-sky-400" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Protocol & Validator Governance ({network})
            </h2>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              System Object{' '}
              <button
                type="button"
                onClick={() =>
                  snapshot && onInspect({ kind: 'object', id: snapshot.systemStateObjectId })
                }
                className="font-mono text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
              >
                0x5::NebulaSystemState
              </button>
              {snapshot?.treasury && (
                <span>
                  {' '}
                  · Treasury: {snapshot.treasury.balanceNeb.toLocaleString()} NEB
                </span>
              )}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={handleLogout}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Lock Admin Session</span>
        </button>
      </div>

      {actionMsg && (
        <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-700 dark:text-emerald-300">
          {actionMsg}
        </div>
      )}
      {actionErr && (
        <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
          {actionErr}
        </div>
      )}

      {/* Epoch, Gas, Safe Mode & Faucet Controls */}
      {snapshot && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <Sliders className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              <span>Epoch & Consensus</span>
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Current Epoch:{' '}
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {snapshot.epoch}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Advancing the epoch distributes staking rewards, activates pending validators, rebalances voting power, and emits an EpochAdvancedEvent.
            </p>
            <button
              type="button"
              disabled={actionBusy}
              onClick={() =>
                runAdminAction(
                  `/api/admin/${network}/advance-epoch`,
                  {},
                  `Advanced ${network} to Epoch ${snapshot.epoch + 1}.`
                )
              }
              className="w-full py-2 text-xs font-medium bg-sky-600 text-white rounded-lg hover:bg-sky-700 transition-colors cursor-pointer disabled:opacity-50"
            >
              Advance to Epoch {snapshot.epoch + 1}
            </button>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Reference Gas Price (MIST)
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={100}
                step={50}
                value={gasInput}
                onChange={(e) => setGasInput(e.target.value)}
                className="flex-1 px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                disabled={actionBusy}
                onClick={() =>
                  runAdminAction(
                    `/api/admin/${network}/gas-price`,
                    { gasPriceMist: Number(gasInput) },
                    `Updated ${network} reference gas price to ${gasInput} MIST.`
                  )
                }
                className="px-4 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-800 text-white rounded-lg hover:bg-slate-800 dark:hover:bg-slate-700 cursor-pointer disabled:opacity-50"
              >
                Apply
              </button>
            </div>
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
              <span className="text-slate-600 dark:text-slate-400">
                Protocol Safe Mode: <span className="font-semibold">{snapshot.safeMode ? 'Enabled' : 'Disabled'}</span>
              </span>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() =>
                  runAdminAction(
                    `/api/admin/${network}/safe-mode`,
                    { enabled: !snapshot.safeMode },
                    `Safe mode ${!snapshot.safeMode ? 'enabled' : 'disabled'} on ${network}.`
                  )
                }
                className="px-3 py-1.5 font-medium border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                {snapshot.safeMode ? 'Disable' : 'Enable'}
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Network Faucet & Sandbox
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-600 dark:text-slate-400">
                Faucet Status:{' '}
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {snapshot.faucetAvailable ? 'Enabled' : 'Disabled'}
                </span>
              </span>
              {network !== 'mainnet' && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() =>
                    runAdminAction(
                      `/api/admin/${network}/faucet-toggle`,
                      { enabled: !snapshot.faucetAvailable },
                      `Faucet ${!snapshot.faucetAvailable ? 'enabled' : 'disabled'} on ${network}.`
                    )
                  }
                  className="px-3 py-1.5 font-medium border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {snapshot.faucetAvailable ? 'Disable Faucet' : 'Enable Faucet'}
                </button>
              )}
            </div>

            {network === 'devnet' ? (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Reset Devnet back to its initial genesis objects and Move packages.
                </p>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() =>
                    runAdminAction('/api/admin/devnet/reset', {}, 'Devnet reset to genesis state.')
                  }
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 text-xs font-medium border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Reset Devnet Genesis</span>
                </button>
              </div>
            ) : (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                Genesis reset is restricted to Devnet. Switch network to Devnet to wipe sandbox state.
              </div>
            )}
          </div>
        </div>
      )}

      {/* NEB Supply Governance: Max Supply, Mint, Current Supply & Burn */}
      {snapshot && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                NEB Coin Supply Governance ({network})
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Enforces hard Max Supply cap on mints &amp; epoch rewards, tracks live circulating supply, and burns tokens from Protocol Treasury.
              </p>
            </div>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              Remaining Mintable: {Math.max(0, snapshot.supply.maxSupplyNeb - snapshot.supply.currentSupplyNeb).toLocaleString()} NEB
            </span>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60">
              <div className="text-xs text-slate-500 dark:text-slate-400">Current / Total Supply</div>
              <div className="mt-1 text-base font-semibold font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                {snapshot.supply.currentSupplyNeb.toLocaleString()} NEB
              </div>
            </div>
            <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60">
              <div className="text-xs text-slate-500 dark:text-slate-400">Max Supply Cap</div>
              <div className="mt-1 text-base font-semibold font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                {snapshot.supply.maxSupplyNeb.toLocaleString()} NEB
              </div>
            </div>
            <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60">
              <div className="text-xs text-slate-500 dark:text-slate-400">Cumulative Minted</div>
              <div className="mt-1 text-base font-semibold font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                +{snapshot.supply.totalMintedNeb.toLocaleString()} NEB
              </div>
            </div>
            <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60">
              <div className="text-xs text-slate-500 dark:text-slate-400">Cumulative Burned</div>
              <div className="mt-1 text-base font-semibold font-mono text-amber-600 dark:text-amber-400 tabular-nums">
                -{snapshot.supply.totalBurnedNeb.toLocaleString()} NEB
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 pt-1">
            {/* Mint NEB */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Mint Native NEB
                </span>
                {snapshot.treasury && (
                  <button
                    type="button"
                    onClick={() => setMintRecipient(snapshot.treasury!.address)}
                    className="text-[11px] font-medium text-sky-600 dark:text-sky-400 hover:underline cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Use Treasury
                  </button>
                )}
              </div>
              <input
                type="text"
                value={mintRecipient}
                onChange={(e) => setMintRecipient(e.target.value)}
                placeholder="Recipient 0x... address"
                className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={mintAmount}
                  onChange={(e) => setMintAmount(e.target.value)}
                  placeholder="Amount NEB"
                  className="flex-1 px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  disabled={actionBusy || !mintRecipient.trim()}
                  onClick={() =>
                    runAdminAction(
                      `/api/admin/${network}/supply/mint`,
                      { recipient: mintRecipient, amountNeb: Number(mintAmount) },
                      `Minted ${Number(mintAmount).toLocaleString()} NEB to ${truncateHex(mintRecipient, 6, 4)} on ${network}.`
                    )
                  }
                  className="px-4 py-2 text-xs font-medium bg-sky-600 text-white rounded-lg hover:bg-sky-700 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  Mint NEB
                </button>
              </div>
            </div>

            {/* Burn Treasury NEB */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Burn from Protocol Treasury
                </span>
                {snapshot.treasury && (
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                    Avail: {snapshot.treasury.balanceNeb.toLocaleString()} NEB
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                Permanently destroys Coin&lt;NEB&gt; objects held by Protocol Treasury and reduces current supply.
              </p>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={burnAmount}
                  onChange={(e) => setBurnAmount(e.target.value)}
                  placeholder="Burn NEB"
                  className="flex-1 px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() =>
                    runAdminAction(
                      `/api/admin/${network}/supply/burn`,
                      { amountNeb: Number(burnAmount) },
                      `Burned ${Number(burnAmount).toLocaleString()} NEB from Protocol Treasury on ${network}.`
                    )
                  }
                  className="px-4 py-2 text-xs font-medium border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 rounded-lg hover:bg-amber-50 dark:hover:bg-amber-950/30 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  Burn NEB
                </button>
              </div>
            </div>

            {/* Update Max Supply Cap */}
            <div className="space-y-2.5">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Max Supply Cap (NEB)
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                Must remain greater than or equal to current circulating supply ({snapshot.supply.currentSupplyNeb.toLocaleString()} NEB).
              </p>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={1}
                  step={1000}
                  value={maxSupplyInput}
                  onChange={(e) => setMaxSupplyInput(e.target.value)}
                  className="flex-1 px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() =>
                    runAdminAction(
                      `/api/admin/${network}/supply/max`,
                      { maxSupplyNeb: Number(maxSupplyInput) },
                      `Updated ${network} max supply cap to ${Number(maxSupplyInput).toLocaleString()} NEB.`
                    )
                  }
                  className="px-4 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-800 text-white rounded-lg hover:bg-slate-800 dark:hover:bg-slate-700 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  Update Cap
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Validator Committee Administration */}
      {snapshot && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Validator Committee ({snapshot.validators.length})
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Provision new Nebula DAG consensus validators or toggle active/pending committee membership.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={valName}
                onChange={(e) => setValName(e.target.value)}
                placeholder="Validator node name..."
                className="px-3 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
              <input
                type="number"
                value={valStake}
                onChange={(e) => setValStake(e.target.value)}
                placeholder="Stake NEB"
                className="w-28 px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
              <input
                type="number"
                step="0.5"
                value={valComm}
                onChange={(e) => setValComm(e.target.value)}
                placeholder="Comm %"
                className="w-20 px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                disabled={actionBusy || !valName.trim()}
                onClick={() => {
                  runAdminAction(
                    `/api/admin/${network}/validators`,
                    {
                      name: valName,
                      stakingPoolNeb: Number(valStake),
                      commissionRate: Number(valComm),
                      gasPriceQuote: Number(valGasQuote),
                    },
                    `Provisioned validator ${valName} on ${network}.`
                  );
                  setValName('');
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-sky-600 text-white rounded-lg hover:bg-sky-700 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Validator</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5">Validator</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Voting Power</th>
                  <th className="py-3 px-4 text-right">Staked NEB</th>
                  <th className="py-3 px-4 text-right">Commission</th>
                  <th className="py-3 px-5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {snapshot.validators.map((v) => (
                  <tr key={v.address} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-5">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{v.name}</div>
                      <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {truncateHex(v.address, 8, 6)}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={
                          v.status === 'Active'
                            ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                            : 'text-amber-600 dark:text-amber-400 font-medium'
                        }
                      >
                        {v.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {(v.votingPower / 100).toFixed(2)}%
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {v.stakingPoolNeb.toLocaleString()}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {v.commissionRate.toFixed(1)}%
                    </td>
                    <td className="py-3 px-5 text-right">
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() =>
                          runAdminAction(
                            `/api/admin/${network}/validators/status`,
                            {
                              address: v.address,
                              status: v.status === 'Active' ? 'Pending' : 'Active',
                            },
                            `Set ${v.name} status to ${v.status === 'Active' ? 'Pending' : 'Active'}.`
                          )
                        }
                        className="px-2.5 py-1 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        {v.status === 'Active' ? 'Pause' : 'Activate'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
