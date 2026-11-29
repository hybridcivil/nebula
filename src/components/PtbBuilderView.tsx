import { useMemo, useState } from 'react';
import { Plus, Trash2, Zap } from 'lucide-react';
import type {
  NebulaObject,
  NebulaTransaction,
  NetworkId,
  PtbCommand,
  WalletAccount,
} from '../shared/nebulaTypes';
import type { InspectorTarget } from './EntityInspector';
import { MIST_PER_NEB, formatNeb, shortTypeName, truncateHex } from '../utils/format';
import { executeSignedPtb } from '../utils/webCryptoWallet';

interface PtbBuilderViewProps {
  network: NetworkId;
  activeWallet: WalletAccount | null;
  wallets: WalletAccount[];
  objects: NebulaObject[];
  onTxExecuted: (tx: NebulaTransaction) => void;
  onInspect: (target: InspectorTarget) => void;
  onOpenWalletTab?: () => void;
}

export function PtbBuilderView({
  network,
  activeWallet,
  wallets,
  objects,
  onTxExecuted,
  onInspect,
  onOpenWalletTab,
}: PtbBuilderViewProps) {
  const [commands, setCommands] = useState<PtbCommand[]>([]);
  const [newCmdKind, setNewCmdKind] = useState<'SplitCoins' | 'MergeCoins' | 'TransferObjects'>('SplitCoins');
  const [selectedCoinId, setSelectedCoinId] = useState('');
  const [splitNeb, setSplitNeb] = useState('1.5');
  const [destCoinId, setDestCoinId] = useState('');
  const [sourceCoinId, setSourceCoinId] = useState('');
  const [transferObjId, setTransferObjId] = useState('');
  const [transferRecipient, setTransferRecipient] = useState('');
  const [gasBudgetNeb, setGasBudgetNeb] = useState('0.05');
  const [executing, setExecuting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<NebulaTransaction | null>(null);

  const ownedObjects = useMemo(() => {
    if (!activeWallet) return [];
    return objects.filter(
      (o) =>
        o.owner.kind === 'AddressOwner' &&
        o.owner.address.toLowerCase() === activeWallet.address.toLowerCase()
    );
  }, [objects, activeWallet]);

  const ownedCoins = useMemo(
    () => ownedObjects.filter((o) => o.type === '0x2::coin::Coin<0x2::neb::NEB>'),
    [ownedObjects]
  );

  const addCommand = () => {
    setError(null);
    if (newCmdKind === 'SplitCoins') {
      const coinId = selectedCoinId || ownedCoins[0]?.objectId;
      const amtMist = Math.round(Number(splitNeb) * MIST_PER_NEB);
      if (!coinId || amtMist <= 0) {
        setError('Select an owned NEB coin and enter a positive split amount.');
        return;
      }
      setCommands((prev) => [...prev, { kind: 'SplitCoins', coinObjectId: coinId, amounts: [amtMist] }]);
    } else if (newCmdKind === 'MergeCoins') {
      const dest = destCoinId || ownedCoins[0]?.objectId;
      const src = sourceCoinId || ownedCoins[1]?.objectId;
      if (!dest || !src || dest === src) {
        setError('Select two distinct owned NEB coin objects to merge.');
        return;
      }
      setCommands((prev) => [...prev, { kind: 'MergeCoins', destinationCoinId: dest, sourceCoinIds: [src] }]);
    } else if (newCmdKind === 'TransferObjects') {
      const objId = transferObjId || ownedObjects[0]?.objectId;
      const recipient = transferRecipient.trim() || wallets.find((w) => w.address !== activeWallet?.address)?.address || '';
      if (!objId || !recipient.startsWith('0x')) {
        setError('Select an owned object and provide a valid 0x recipient address.');
        return;
      }
      setCommands((prev) => [...prev, { kind: 'TransferObjects', objectIds: [objId], recipient }]);
    }
  };

  const executePtb = async () => {
    if (!activeWallet || commands.length === 0) return;
    setExecuting(true);
    setError(null);
    try {
      const { data } = await executeSignedPtb({
        network,
        sender: activeWallet.address,
        commands,
        gasBudget: Math.round(Number(gasBudgetNeb || 0.05) * MIST_PER_NEB),
      });
      if (data && data.digest) {
        const tx = data as NebulaTransaction;
        setReceipt(tx);
        onTxExecuted(tx);
        if (tx.status === 'failure') {
          setError(tx.error || 'PTB execution failed');
        } else {
          setCommands([]);
        }
      } else {
        throw new Error(data.error || 'PTB execution failed');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PTB execution failed');
    } finally {
      setExecuting(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Command Composer */}
      <div className="lg:col-span-7 space-y-6">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
          <div className="pb-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Programmable Transaction Block Composer
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Chain up to 1,024 heterogeneous commands into a single atomic transaction signed once by{' '}
                <span className="font-mono">{activeWallet ? truncateHex(activeWallet.address, 8, 6) : 'your connected wallet'}</span>.
              </p>
            </div>
            {!activeWallet && onOpenWalletTab && (
              <button
                type="button"
                onClick={onOpenWalletTab}
                className="px-3 py-1.5 text-xs font-medium bg-sky-600 text-white rounded-lg hover:bg-sky-700 cursor-pointer whitespace-nowrap shrink-0"
              >
                Connect Wallet
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-lg border border-slate-200 dark:border-slate-800 w-fit">
            {(['SplitCoins', 'MergeCoins', 'TransferObjects'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setNewCmdKind(k)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  newCmdKind === k
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {k}
              </button>
            ))}
          </div>

          {newCmdKind === 'SplitCoins' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Source Coin&lt;NEB&gt; Object
                </label>
                <select
                  value={selectedCoinId || ownedCoins[0]?.objectId || ''}
                  onChange={(e) => setSelectedCoinId(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                >
                  {ownedCoins.map((c) => (
                    <option key={c.objectId} value={c.objectId}>
                      {truncateHex(c.objectId, 8, 4)} ({formatNeb(Number(c.fields.balance || 0))} NEB)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Split Amount (NEB)
                </label>
                <input
                  type="number"
                  min="0.001"
                  step="0.1"
                  value={splitNeb}
                  onChange={(e) => setSplitNeb(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
          )}

          {newCmdKind === 'MergeCoins' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Destination Coin
                </label>
                <select
                  value={destCoinId || ownedCoins[0]?.objectId || ''}
                  onChange={(e) => setDestCoinId(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                >
                  {ownedCoins.map((c) => (
                    <option key={c.objectId} value={c.objectId}>
                      {truncateHex(c.objectId, 8, 4)} ({formatNeb(Number(c.fields.balance || 0))} NEB)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Source Coin (Will Be Deleted + Storage Rebate)
                </label>
                <select
                  value={sourceCoinId || ownedCoins[1]?.objectId || ''}
                  onChange={(e) => setSourceCoinId(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                >
                  {ownedCoins.map((c) => (
                    <option key={c.objectId} value={c.objectId}>
                      {truncateHex(c.objectId, 8, 4)} ({formatNeb(Number(c.fields.balance || 0))} NEB)
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {newCmdKind === 'TransferObjects' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Owned Object to Transfer
                </label>
                <select
                  value={transferObjId || ownedObjects[0]?.objectId || ''}
                  onChange={(e) => setTransferObjId(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                >
                  {ownedObjects.map((o) => (
                    <option key={o.objectId} value={o.objectId}>
                      {truncateHex(o.objectId, 8, 4)} ({shortTypeName(o.type)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Recipient Address
                </label>
                <input
                  type="text"
                  value={transferRecipient}
                  onChange={(e) => setTransferRecipient(e.target.value)}
                  placeholder={wallets.find((w) => w.address !== activeWallet?.address)?.address || '0x...'}
                  className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={addCommand}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Append Command to PTB</span>
          </button>
        </div>

        {/* Queued Commands Queue */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Command Pipeline ({commands.length})
            </h3>
            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-500 dark:text-slate-400">Gas Budget (NEB)</span>
              <input
                type="number"
                step="0.01"
                value={gasBudgetNeb}
                onChange={(e) => setGasBudgetNeb(e.target.value)}
                className="w-20 px-2 py-1 font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          {commands.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
              Add one or more commands above to compose an atomic Programmable Transaction Block.
            </div>
          ) : (
            <div className="space-y-2">
              {commands.map((cmd, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-mono"
                >
                  <div className="truncate pr-3">
                    <span className="font-semibold text-sky-600 dark:text-sky-400">
                      #{idx + 1} {cmd.kind}
                    </span>{' '}
                    <span className="text-slate-600 dark:text-slate-400">
                      {JSON.stringify(cmd)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCommands((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                    aria-label="Remove command"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {error && (
            <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 text-xs font-mono text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <button
            type="button"
            onClick={executePtb}
            disabled={executing || commands.length === 0 || !activeWallet}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium bg-sky-600 text-white rounded-lg hover:bg-sky-700 transition-colors cursor-pointer disabled:opacity-50"
          >
            <Zap className="w-3.5 h-3.5" />
            <span>{executing ? 'Signing & Broadcasting...' : `Execute Atomic PTB on ${network}`}</span>
          </button>
        </div>
      </div>

      {/* Serialized PTB Preview & Receipt */}
      <div className="lg:col-span-5 space-y-6">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Serialized Transaction Data
          </h3>
          <pre className="p-4 rounded-lg bg-slate-950 text-slate-200 font-mono text-[11px] overflow-x-auto max-h-80">
            {JSON.stringify(
              {
                network,
                sender: activeWallet?.address || '0x0',
                gasBudgetMist: Math.round(Number(gasBudgetNeb || 0.05) * MIST_PER_NEB),
                commands,
              },
              null,
              2
            )}
          </pre>
        </div>

        {receipt && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                Execution Result
              </span>
              <span
                className={
                  receipt.status === 'success'
                    ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                    : 'text-red-600 dark:text-red-400 font-semibold'
                }
              >
                {receipt.status === 'success' ? 'Success' : 'Rolled Back'}
              </span>
            </div>
            <div className="text-slate-500 dark:text-slate-400 tabular-nums">
              Checkpoint #{receipt.checkpoint.toLocaleString()} · Net Gas{' '}
              {formatNeb(receipt.gas.netGasUsed, 5)} NEB
            </div>
            <button
              type="button"
              onClick={() => onInspect({ kind: 'transaction', id: receipt.digest })}
              className="w-full py-2 font-mono text-sky-600 dark:text-sky-400 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Inspect {truncateHex(receipt.digest, 12, 8)}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
