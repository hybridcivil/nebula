import { useMemo, useState } from 'react';
import { Check, Copy, Droplets, Plus, Send } from 'lucide-react';
import type {
  NebulaObject,
  NebulaTransaction,
  NetworkId,
  WalletAccount,
} from '../shared/nebulaTypes';
import type { InspectorTarget } from './EntityInspector';
import { formatNeb, shortTypeName, truncateHex } from '../utils/format';

interface WalletFaucetViewProps {
  network: NetworkId;
  wallets: WalletAccount[];
  activeWallet: WalletAccount | null;
  objects: NebulaObject[];
  onSwitchWallet: (address: string) => Promise<void>;
  onCreateWallet: (label: string) => Promise<void>;
  onRequestFaucet: (address: string, amountNeb: number) => Promise<NebulaTransaction>;
  onTxExecuted: (tx: NebulaTransaction) => void;
  onInspect: (target: InspectorTarget) => void;
}

export function WalletFaucetView({
  network,
  wallets,
  activeWallet,
  objects,
  onSwitchWallet,
  onCreateWallet,
  onRequestFaucet,
  onTxExecuted,
  onInspect,
}: WalletFaucetViewProps) {
  const [newLabel, setNewLabel] = useState('');
  const [creating, setCreating] = useState(false);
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

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      await onCreateWallet(newLabel);
      setNewLabel('');
    } finally {
      setCreating(false);
    }
  };

  const handleFaucet = async () => {
    const target = faucetTarget.trim() || activeWallet?.address || '';
    if (!target) return;
    setFauceting(true);
    setFaucetErr(null);
    setFaucetMsg(null);
    try {
      const tx = await onRequestFaucet(target, faucetAmount);
      setFaucetMsg(`Minted ${faucetAmount} NEB to ${truncateHex(target, 8, 6)} (Tx ${truncateHex(tx.digest, 8, 6)})`);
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
      const res = await fetch(`/api/${network}/ptb`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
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
        }),
      });
      const data = await res.json();
      if (data && data.digest) {
        const tx = data as NebulaTransaction;
        onTxExecuted(tx);
        if (tx.status === 'failure') {
          setSendErr(tx.error || 'Transfer failed');
        } else {
          setSendRecipient('');
        }
      } else {
        throw new Error(data.error || 'Transfer failed');
      }
    } catch (err) {
      setSendErr(err instanceof Error ? err.message : 'Transfer failed');
    } finally {
      setSending(false);
    }
  };

  const copyAddress = (addr: string) => {
    navigator.clipboard?.writeText(addr);
    setCopiedAddr(addr);
    setTimeout(() => setCopiedAddr(null), 1400);
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left: Ed25519 Keystore Accounts */}
      <div className="xl:col-span-5 space-y-5">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Ed25519 Developer Keystore
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {wallets.length} accounts
            </span>
          </div>

          <div className="space-y-2">
            {wallets.map((w) => {
              const isActive = activeWallet?.address === w.address;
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
                      onClick={() => onSwitchWallet(w.address)}
                      className="text-left min-w-0 flex-1 cursor-pointer"
                    >
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {w.label}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                        {truncateHex(w.address, 12, 8)}
                      </div>
                    </button>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                        {formatNeb(balMist)} NEB
                      </span>
                      <button
                        type="button"
                        onClick={() => copyAddress(w.address)}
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

          <form onSubmit={handleCreate} className="flex items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <input
              type="text"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="New keypair label..."
              className="flex-1 px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={creating}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-800 text-white rounded-lg hover:bg-slate-800 dark:hover:bg-slate-700 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Generate</span>
            </button>
          </form>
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
                  Recipient Address (defaults to active signer)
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
                disabled={fauceting}
                className="w-full py-2.5 text-xs font-medium bg-sky-600 text-white rounded-lg hover:bg-sky-700 transition-colors cursor-pointer disabled:opacity-50"
              >
                {fauceting ? 'Minting NEB...' : `Request ${faucetAmount} ${network} NEB`}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Right: Transfer NEB & Owned Objects */}
      <div className="xl:col-span-7 space-y-5">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Active Signer Balance</div>
              <div className="text-2xl font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                {formatNeb(totalBalanceMist)} NEB
              </div>
            </div>
            {activeWallet && (
              <button
                type="button"
                onClick={() => onInspect({ kind: 'address', id: activeWallet.address })}
                className="px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Inspect Address History
              </button>
            )}
          </div>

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
              <span>Quick fill:</span>
              {wallets
                .filter((w) => w.address !== activeWallet?.address)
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
              disabled={sending || !activeWallet}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-slate-900 dark:bg-sky-600 text-white rounded-lg hover:bg-slate-800 dark:hover:bg-sky-700 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{sending ? 'Broadcasting...' : 'Send NEB'}</span>
            </button>
          </form>
        </div>

        {/* Owned Objects Inventory */}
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
      </div>
    </div>
  );
}
