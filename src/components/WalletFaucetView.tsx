import { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Droplets,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  Plus,
  Send,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import type {
  NebulaObject,
  NebulaTransaction,
  NetworkId,
  WalletAccount,
} from '../shared/nebulaTypes';
import type { InspectorTarget } from './EntityInspector';
import { useFirebase } from '../contexts/FirebaseContext';
import { upsertCloudWallet } from '../utils/firestoreSync';
import { formatNeb, shortTypeName, truncateHex } from '../utils/format';
import { executeSignedPtb, exportBrowserSecretKeyHex } from '../utils/webCryptoWallet';

interface WalletFaucetViewProps {
  network: NetworkId;
  myWallets: WalletAccount[];
  directoryWallets: WalletAccount[];
  activeWallet: WalletAccount | null;
  objects: NebulaObject[];
  onSwitchWallet: (address: string) => Promise<void>;
  onDisconnectWallet: () => void;
  onCreateWallet: (label: string) => Promise<void>;
  onImportWallet: (secretKeyHex: string, label: string) => Promise<void>;
  onRequestFaucet: (address: string, amountNeb: number) => Promise<NebulaTransaction>;
  onTxExecuted: (tx: NebulaTransaction) => void;
  onInspect: (target: InspectorTarget) => void;
}

export function WalletFaucetView({
  network,
  myWallets,
  directoryWallets,
  activeWallet,
  objects,
  onSwitchWallet,
  onDisconnectWallet,
  onCreateWallet,
  onImportWallet,
  onRequestFaucet,
  onTxExecuted,
  onInspect,
}: WalletFaucetViewProps) {
  const [newLabel, setNewLabel] = useState('');
  const [creating, setCreating] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);

  const [showImport, setShowImport] = useState(false);
  const [importHex, setImportHex] = useState('');
  const [importLabel, setImportLabel] = useState('');
  const [importing, setImporting] = useState(false);
  const [importErr, setImportErr] = useState<string | null>(null);

  const [showBackupKey, setShowBackupKey] = useState(false);

  const [faucetTarget, setFaucetTarget] = useState('');
  const [faucetAmount, setFaucetAmount] = useState(10);
  const [fauceting, setFauceting] = useState(false);
  const [faucetMsg, setFaucetMsg] = useState<string | null>(null);
  const [faucetErr, setFaucetErr] = useState<string | null>(null);

  const [sendRecipient, setSendRecipient] = useState('');
  const [sendAmountNeb, setSendAmountNeb] = useState('1.0');
  const [sending, setSending] = useState(false);
  const [sendErr, setSendErr] = useState<string | null>(null);
  const [copiedAddr, setCopiedAddr] = useState<string | null>(null);

  const { user, authBusy, cloudTxs, signInWithGoogle } = useFirebase();
  const [syncingCloud, setSyncingCloud] = useState(false);

  const handleSyncActiveToCloud = async () => {
    if (!user || !user.emailVerified || !activeWallet) return;
    setSyncingCloud(true);
    try {
      await upsertCloudWallet({
        ownerUid: user.uid,
        address: activeWallet.address,
        label: activeWallet.label,
        publicKeyHex: activeWallet.publicKeyHex,
        isPublic: true,
      });
    } finally {
      setSyncingCloud(false);
    }
  };

  const activeObjects = useMemo(() => {
    if (!activeWallet) return [];
    return objects.filter(
      (o) =>
        o.owner.kind === 'AddressOwner' &&
        o.owner.address.toLowerCase() === activeWallet.address.toLowerCase()
    );
  }, [objects, activeWallet]);

  const totalBalanceMist = useMemo(() => {
    return activeObjects
      .filter((o) => o.type === '0x2::coin::Coin<0x2::neb::NEB>')
      .reduce((sum, c) => sum + Number(c.fields.balance || 0), 0);
  }, [activeObjects]);

  const activeSecretHex = activeWallet ? exportBrowserSecretKeyHex(activeWallet.address) : null;

  const handleCreate = async () => {
    setCreating(true);
    setCreateErr(null);
    try {
      await onCreateWallet(newLabel);
      setNewLabel('');
      setShowBackupKey(false);
    } catch (err) {
      setCreateErr(err instanceof Error ? err.message : 'Failed to create wallet');
    } finally {
      setCreating(false);
    }
  };

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    setImporting(true);
    setImportErr(null);
    try {
      await onImportWallet(importHex, importLabel);
      setImportHex('');
      setImportLabel('');
      setShowImport(false);
      setShowBackupKey(false);
    } catch (err) {
      setImportErr(err instanceof Error ? err.message : 'Invalid Ed25519 private key');
    } finally {
      setImporting(false);
    }
  };

  const handleFaucet = async () => {
    const target = faucetTarget.trim() || activeWallet?.address || '';
    if (!target) {
      setFaucetErr('Connect a wallet or paste a 0x... recipient address first.');
      return;
    }
    setFauceting(true);
    setFaucetErr(null);
    setFaucetMsg(null);
    try {
      const tx = await onRequestFaucet(target, faucetAmount);
      setFaucetMsg(
        `Minted ${faucetAmount} NEB to ${truncateHex(target, 8, 6)} (Tx ${truncateHex(tx.digest, 8, 6)})`
      );
    } catch (err) {
      setFaucetErr(err instanceof Error ? err.message : 'Faucet failed');
    } finally {
      setFauceting(false);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWallet) return;
    const recipient = sendRecipient.trim();
    const amount = Number(sendAmountNeb);
    if (!recipient.startsWith('0x') || amount <= 0) {
      setSendErr('Enter a valid 0x recipient address and positive NEB amount.');
      return;
    }
    setSending(true);
    setSendErr(null);
    try {
      const { ok, data } = await executeSignedPtb({
        network,
        sender: activeWallet.address,
        commands: [
          {
            kind: 'MoveCall',
            packageId: '0x0000000000000000000000000000000000000000000000000000000000000002',
            module: 'neb',
            function: 'transfer_neb',
            typeArgs: [],
            args: [recipient, amount],
          },
        ],
      });
      if (data && data.digest) {
        const tx = data as NebulaTransaction;
        onTxExecuted(tx);
        if (tx.status === 'failure') {
          setSendErr(tx.error || 'Transfer failed');
        } else {
          setSendRecipient('');
        }
      } else if (!ok) {
        throw new Error(data.error || 'Transfer failed');
      }
    } catch (err) {
      setSendErr(err instanceof Error ? err.message : 'Transfer failed');
    } finally {
      setSending(false);
    }
  };

  const copyText = (text: string, tag: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedAddr(tag);
    setTimeout(() => setCopiedAddr(null), 1400);
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left: This Device's Non-Custodial Ed25519 Keystore */}
      <div className="xl:col-span-5 space-y-5">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                My Device Wallets (Ed25519)
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Private keys stay encrypted inside this browser&apos;s IndexedDB only.
              </p>
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
              {myWallets.length} saved
            </span>
          </div>

          {myWallets.length === 0 ? (
            <div className="p-4 rounded-lg border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1.5">
              <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                No wallet connected on this device
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                Every visitor starts disconnected. Create your own Ed25519 wallet below or import a private key hex to get started.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {myWallets.map((w) => {
                const isActive = activeWallet?.address.toLowerCase() === w.address.toLowerCase();
                const balMist = objects
                  .filter(
                    (o) =>
                      o.type === '0x2::coin::Coin<0x2::neb::NEB>' &&
                      o.owner.kind === 'AddressOwner' &&
                      o.owner.address.toLowerCase() === w.address.toLowerCase()
                  )
                  .reduce((s, c) => s + Number(c.fields.balance || 0), 0);

                return (
                  <div
                    key={w.address}
                    className={`p-3.5 rounded-lg border transition-colors ${
                      isActive
                        ? 'border-sky-500/60 bg-sky-50/50 dark:bg-sky-950/30'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setShowBackupKey(false);
                          onSwitchWallet(w.address);
                        }}
                        className="text-left min-w-0 flex-1 cursor-pointer"
                      >
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {w.label}
                          </span>
                          <span className="text-[11px] font-medium text-sky-600 dark:text-sky-400">
                            {isActive ? 'Connected' : 'Connect'}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                          {truncateHex(w.address, 12, 8)} · Local Ed25519 Key
                        </div>
                      </button>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                          {formatNeb(balMist)} NEB
                        </span>
                        <button
                          type="button"
                          onClick={() => copyText(w.address, w.address)}
                          className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 cursor-pointer"
                          title="Copy address"
                        >
                          {copiedAddr === w.address ? (
                            <Check className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Create or Import Private Wallet */}
          <div className="space-y-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
            <input
              type="text"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="Wallet label (e.g. Rafiq Phone)..."
              className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
            {createErr && (
              <div className="p-2 rounded-lg border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
                {createErr}
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={creating}
                onClick={handleCreate}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium bg-sky-600 text-white rounded-lg hover:bg-sky-700 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{creating ? 'Creating...' : 'Create New Wallet'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowImport((s) => !s);
                  setImportErr(null);
                }}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>{showImport ? 'Hide Import' : 'Import Key'}</span>
              </button>
            </div>

            {showImport && (
              <form
                onSubmit={handleImport}
                className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-2.5"
              >
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Import Ed25519 Private Key (Hex)
                </div>
                <input
                  type="text"
                  value={importLabel}
                  onChange={(e) => setImportLabel(e.target.value)}
                  placeholder="Account label (optional)"
                  className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
                <input
                  type="password"
                  value={importHex}
                  onChange={(e) => setImportHex(e.target.value)}
                  placeholder="0x... 64-char Ed25519 private key hex"
                  className="w-full px-3 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
                {importErr && (
                  <div className="text-[11px] text-red-600 dark:text-red-400">{importErr}</div>
                )}
                <button
                  type="submit"
                  disabled={importing || !importHex.trim()}
                  className="w-full py-2 text-xs font-medium bg-slate-900 dark:bg-sky-600 text-white rounded-lg hover:bg-slate-800 dark:hover:bg-sky-700 cursor-pointer disabled:opacity-50"
                >
                  {importing ? 'Importing Key...' : 'Import & Connect Wallet'}
                </button>
              </form>
            )}
          </div>
        </div>

        {/* Network Faucet */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Droplets className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Nebula {network.charAt(0).toUpperCase() + network.slice(1)} Faucet
            </h2>
          </div>

          {network === 'mainnet' ? (
            <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-600 dark:text-slate-400">
              Test faucets are disabled on Mainnet. Switch to <span className="font-semibold text-slate-900 dark:text-slate-100">Testnet</span> or{' '}
              <span className="font-semibold text-slate-900 dark:text-slate-100">Devnet</span> to mint free test NEB gas coins.
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Recipient Address {activeWallet ? '(defaults to connected wallet)' : '(connect wallet or paste 0x...)'}
                </label>
                <input
                  type="text"
                  value={faucetTarget}
                  onChange={(e) => setFaucetTarget(e.target.value)}
                  placeholder={activeWallet?.address || '0x...'}
                  className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex items-center gap-2">
                {[10, 25, 50].map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setFaucetAmount(amt)}
                    className={`px-3 py-1.5 text-xs font-mono font-medium rounded-lg border transition-colors cursor-pointer ${
                      faucetAmount === amt
                        ? 'border-sky-500 bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {amt} NEB
                  </button>
                ))}
              </div>

              {faucetMsg && (
                <div className="p-2.5 rounded-lg border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-700 dark:text-emerald-300">
                  {faucetMsg}
                </div>
              )}
              {faucetErr && (
                <div className="p-2.5 rounded-lg border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
                  {faucetErr}
                </div>
              )}

              <button
                type="button"
                onClick={handleFaucet}
                disabled={fauceting || (!activeWallet && !faucetTarget.trim())}
                className="w-full py-2.5 text-xs font-medium bg-sky-600 text-white rounded-lg hover:bg-sky-700 transition-colors cursor-pointer disabled:opacity-50"
              >
                {fauceting ? 'Minting NEB...' : `Request ${faucetAmount} ${network} NEB`}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Right: Connected Wallet Controls, Transfer & Owned Objects */}
      <div className="xl:col-span-7 space-y-5">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          {!activeWallet ? (
            <div className="py-6 text-center space-y-2.5">
              <div className="mx-auto w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-500 dark:text-slate-400">
                <Wallet className="w-5 h-5" />
              </div>
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                No Wallet Connected
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                {myWallets.length > 0
                  ? 'Select one of your saved device wallets on the left to unlock signing, send NEB, or publish Move contracts.'
                  : 'Create a private Ed25519 wallet or import your key on the left. Starter gas (10 Testnet NEB) is automatically credited when you create a wallet.'}
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>{activeWallet.label} · Non-Custodial Ed25519</span>
                  </div>
                  <div className="text-2xl font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                    {formatNeb(totalBalanceMist)} NEB
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                    {activeWallet.address}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {user && user.emailVerified ? (
                    <button
                      type="button"
                      disabled={syncingCloud}
                      onClick={handleSyncActiveToCloud}
                      className="px-3 py-1.5 text-xs font-medium border border-emerald-200 dark:border-emerald-900/50 text-emerald-700 dark:text-emerald-300 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer whitespace-nowrap disabled:opacity-50"
                    >
                      {syncingCloud ? 'Syncing...' : 'Sync Address to Cloud'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={authBusy}
                      onClick={signInWithGoogle}
                      className="px-3 py-1.5 text-xs font-medium border border-sky-200 dark:border-sky-900/50 text-sky-700 dark:text-sky-300 rounded-lg hover:bg-sky-50 dark:hover:bg-sky-950/30 cursor-pointer whitespace-nowrap disabled:opacity-50"
                    >
                      {authBusy ? 'Signing in...' : 'Google Cloud Sync'}
                    </button>
                  )}
                  {activeSecretHex && (
                    <button
                      type="button"
                      onClick={() => setShowBackupKey((s) => !s)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                    >
                      {showBackupKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      <span>{showBackupKey ? 'Hide Key' : 'Backup Key'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onInspect({ kind: 'address', id: activeWallet.address })}
                    className="px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                  >
                    History
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowBackupKey(false);
                      onDisconnectWallet();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-red-200 dark:border-red-900/50 text-red-700 dark:text-red-300 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer whitespace-nowrap"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Disconnect</span>
                  </button>
                </div>
              </div>

              {showBackupKey && activeSecretHex && (
                <div className="p-3.5 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 space-y-2">
                  <div className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                    Private Key Backup (Never share with anyone)
                  </div>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 px-2.5 py-1.5 rounded bg-white dark:bg-slate-950 border border-amber-200 dark:border-amber-900/50 font-mono text-[11px] text-slate-900 dark:text-slate-100 break-all">
                      {activeSecretHex}
                    </code>
                    <button
                      type="button"
                      onClick={() => copyText(activeSecretHex, 'backup-key')}
                      className="px-2.5 py-1.5 text-xs font-medium bg-amber-900 text-white rounded-md hover:bg-amber-800 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {copiedAddr === 'backup-key' ? 'Copied' : 'Copy Key'}
                    </button>
                  </div>
                </div>
              )}

              <form onSubmit={handleSend} className="space-y-3">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Send NEB Coin
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <input
                      type="text"
                      value={sendRecipient}
                      onChange={(e) => setSendRecipient(e.target.value)}
                      placeholder="Recipient 0x address..."
                      className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <input
                      type="number"
                      step="0.01"
                      min="0.001"
                      value={sendAmountNeb}
                      onChange={(e) => setSendAmountNeb(e.target.value)}
                      placeholder="Amount NEB"
                      className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <span>Quick fill recipient:</span>
                  {directoryWallets
                    .filter((w) => w.address.toLowerCase() !== activeWallet.address.toLowerCase())
                    .slice(0, 6)
                    .map((w) => (
                      <button
                        key={w.address}
                        type="button"
                        onClick={() => setSendRecipient(w.address)}
                        className="text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                      >
                        {w.label}
                      </button>
                    ))}
                </div>

                {sendErr && (
                  <div className="p-2.5 rounded-lg border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
                    {sendErr}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={sending}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-slate-900 dark:bg-sky-600 text-white rounded-lg hover:bg-slate-800 dark:hover:bg-sky-700 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{sending ? 'Signing & Broadcasting...' : 'Sign & Send NEB'}</span>
                </button>
              </form>
            </>
          )}
        </div>

        {/* Owned Objects Inventory */}
        {activeWallet && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Owned Objects ({activeObjects.length})
              </h3>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Click any object to inspect Move state
              </span>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {activeObjects.map((obj) => (
                <button
                  key={obj.objectId}
                  type="button"
                  onClick={() => onInspect({ kind: 'object', id: obj.objectId })}
                  className="w-full flex items-center justify-between px-5 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                >
                  <div className="min-w-0 pr-4">
                    <div className="text-xs font-mono font-medium text-sky-600 dark:text-sky-400 truncate">
                      {truncateHex(obj.objectId, 12, 8)}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                      {shortTypeName(obj.type)} · v{obj.version}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    {obj.type === '0x2::coin::Coin<0x2::neb::NEB>' ? (
                      <span className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                        {formatNeb(Number(obj.fields.balance || 0))} NEB
                      </span>
                    ) : (
                      <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                        {Object.keys(obj.fields).slice(0, 2).map((k) => `${k}: ${String(obj.fields[k])}`).join(' · ')}
                      </span>
                    )}
                  </div>
                </button>
              ))}
              {activeObjects.length === 0 && (
                <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                  No owned objects on {network} for this account yet.
                </div>
              )}
            </div>
          </div>
        )}

        {/* Firebase Cloud Synced Activity */}
        {user && user.emailVerified && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Cloud Synced Activity ({cloudTxs.length})
              </h3>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Firestore cross-device receipts
              </span>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {cloudTxs.slice(0, 8).map((tx) => (
                <button
                  key={tx.digest}
                  type="button"
                  onClick={() => onInspect({ kind: 'transaction', id: tx.digest })}
                  className="w-full flex items-center justify-between px-5 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                >
                  <div className="min-w-0 pr-4">
                    <div className="text-xs font-mono font-medium text-sky-600 dark:text-sky-400 truncate">
                      {truncateHex(tx.digest, 12, 8)}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 capitalize">
                      {tx.network} · {tx.kind} · Checkpoint #{tx.checkpoint.toLocaleString()}
                    </div>
                  </div>
                  <span
                    className={`text-xs font-medium shrink-0 ${
                      tx.status === 'success'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {tx.status}
                  </span>
                </button>
              ))}
              {cloudTxs.length === 0 && (
                <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  Signed transactions executed while signed in with Google will appear here across all devices.
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
