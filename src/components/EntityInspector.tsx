import { useEffect, useState } from 'react';
import { ArrowUpRight, Check, Copy, X } from 'lucide-react';
import type {
  Checkpoint,
  MovePackage,
  NebulaObject,
  NebulaTransaction,
  NetworkId,
} from '../shared/nebulaTypes';
import {
  formatMist,
  formatNeb,
  formatOwnerShort,
  formatTimeAgo,
  shortTypeName,
  truncateHex,
} from '../utils/format';

export interface InspectorTarget {
  kind: 'transaction' | 'object' | 'package' | 'checkpoint' | 'address';
  id: string;
}

interface AddressSummaryData {
  address: string;
  totalBalanceMist: number;
  totalBalanceNeb: number;
  coinCount: number;
  ownedObjects: NebulaObject[];
  transactions: NebulaTransaction[];
}

interface EntityInspectorProps {
  network: NetworkId;
  target: InspectorTarget | null;
  onClose: () => void;
  onNavigate: (next: InspectorTarget) => void;
  onOpenInStudio?: (pkgId: string) => void;
}

export function EntityInspector({
  network,
  target,
  onClose,
  onNavigate,
  onOpenInStudio,
}: EntityInspectorProps) {
  const [data, setData] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (!target) {
      setData(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);

    fetch(`/api/${network}/entity/${target.kind}/${encodeURIComponent(target.id)}`)
      .then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error || 'Entity not found');
        }
        return res.json();
      })
      .then((json) => {
        if (!cancelled) setData(json);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load entity');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [network, target]);

  if (!target) return null;

  const copyValue = (val: string) => {
    navigator.clipboard?.writeText(val);
    setCopiedId(val);
    setTimeout(() => setCopiedId(null), 1400);
  };

  const renderCopyBtn = (val: string) => (
    <button
      type="button"
      onClick={() => copyValue(val)}
      className="inline-flex items-center gap-1 px-1.5 py-0.5 text-xs text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 rounded border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
      title="Copy identifier"
    >
      {copiedId === val ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
    </button>
  );

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-[1px]">
      <div className="w-full max-w-2xl bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 h-full flex flex-col shadow-xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="min-w-0">
            <div className="text-xs text-slate-500 dark:text-slate-400 capitalize">
              {network} / {target.kind} Inspector
            </div>
            <div className="flex items-center gap-2 mt-0.5">
              <h2 className="text-base font-semibold font-mono text-slate-900 dark:text-slate-100 truncate">
                {target.kind === 'checkpoint' ? `Checkpoint #${target.id}` : truncateHex(target.id, 14, 10)}
              </h2>
              {renderCopyBtn(target.id)}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            aria-label="Close inspector"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {loading && (
            <div className="space-y-3">
              <div className="h-10 bg-slate-100 dark:bg-slate-800 rounded-lg animate-pulse" />
              <div className="h-28 bg-slate-100 dark:bg-slate-800 rounded-lg animate-pulse" />
              <div className="h-40 bg-slate-100 dark:bg-slate-800 rounded-lg animate-pulse" />
            </div>
          )}

          {error && !loading && (
            <div className="p-4 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {!loading && !error && data !== null && target.kind === 'transaction' && (
            <TransactionDetailView
              tx={data as NebulaTransaction}
              onNavigate={onNavigate}
            />
          )}

          {!loading && !error && data !== null && target.kind === 'object' && (
            <ObjectDetailView
              obj={data as NebulaObject}
              onNavigate={onNavigate}
            />
          )}

          {!loading && !error && data !== null && target.kind === 'package' && (
            <PackageDetailView
              pkg={data as MovePackage}
              onNavigate={onNavigate}
              onOpenInStudio={onOpenInStudio}
            />
          )}

          {!loading && !error && data !== null && target.kind === 'checkpoint' && (
            <CheckpointDetailView
              cp={data as Checkpoint}
              onNavigate={onNavigate}
            />
          )}

          {!loading && !error && data !== null && target.kind === 'address' && (
            <AddressDetailView
              summary={data as AddressSummaryData}
              onNavigate={onNavigate}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function TransactionDetailView({
  tx,
  onNavigate,
}: {
  tx: NebulaTransaction;
  onNavigate: (next: InspectorTarget) => void;
}) {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Status</div>
          <div className={`text-sm font-semibold mt-1 ${tx.status === 'success' ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
            {tx.status === 'success' ? 'Success' : 'Failed'}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Execution Path</div>
          <div className="text-sm font-medium text-slate-900 dark:text-slate-100 mt-1">
            {tx.executionPath}
            {tx.dagRound ? ` (Round ${tx.dagRound.toLocaleString()})` : ''}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Checkpoint</div>
          <button
            type="button"
            onClick={() => onNavigate({ kind: 'checkpoint', id: String(tx.checkpoint) })}
            className="text-sm font-mono text-sky-600 dark:text-sky-400 hover:underline mt-1 cursor-pointer tabular-nums"
          >
            #{tx.checkpoint.toLocaleString()}
          </button>
        </div>
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Timestamp</div>
          <div className="text-sm text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
            {formatTimeAgo(tx.timestamp)}
          </div>
        </div>
      </div>

      {tx.error && (
        <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 text-xs font-mono text-red-700 dark:text-red-300">
          {tx.error}
        </div>
      )}

      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Sender & Signature</h3>
        <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-500 dark:text-slate-400">Sender</span>
            <button
              type="button"
              onClick={() => onNavigate({ kind: 'address', id: tx.sender })}
              className="font-mono text-sky-600 dark:text-sky-400 hover:underline truncate cursor-pointer"
            >
              {tx.sender}
            </button>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-500 dark:text-slate-400">Ed25519 Signature</span>
            <span className="font-mono text-slate-700 dark:text-slate-300 truncate max-w-[360px]">
              {tx.signature}
            </span>
          </div>
        </div>
      </div>

      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Gas & Storage Rebate (MIST)
        </h3>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs">
          <div>
            <div className="text-slate-500 dark:text-slate-400">Computation</div>
            <div className="font-mono font-medium text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
              {formatMist(tx.gas.computationCost)}
            </div>
          </div>
          <div>
            <div className="text-slate-500 dark:text-slate-400">Storage Cost</div>
            <div className="font-mono font-medium text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
              {formatMist(tx.gas.storageCost)}
            </div>
          </div>
          <div>
            <div className="text-slate-500 dark:text-slate-400">Storage Rebate</div>
            <div className="font-mono font-medium text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">
              -{formatMist(tx.gas.storageRebate)}
            </div>
          </div>
          <div>
            <div className="text-slate-500 dark:text-slate-400">Net Gas Used</div>
            <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
              {formatNeb(tx.gas.netGasUsed, 6)} NEB
            </div>
          </div>
        </div>
      </div>

      {tx.commands.length > 0 && (
        <div className="space-y-2.5">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Programmable Transaction Commands ({tx.commands.length})
          </h3>
          <div className="space-y-2">
            {tx.commands.map((cmd, idx) => (
              <div
                key={idx}
                className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-800 dark:text-slate-200 bg-slate-50/70 dark:bg-slate-950/50"
              >
                <div className="font-semibold text-sky-700 dark:text-sky-400 mb-1">
                  #{idx + 1} {cmd.kind}
                </div>
                {cmd.kind === 'MoveCall' && (
                  <div className="break-all text-slate-600 dark:text-slate-300">
                    {truncateHex(cmd.packageId, 8, 6)}::{cmd.module}::{cmd.function}(
                    {cmd.args.map((a) => JSON.stringify(a)).join(', ')})
                  </div>
                )}
                {cmd.kind === 'TransferObjects' && (
                  <div className="text-slate-600 dark:text-slate-300">
                    {cmd.objectIds.length} object(s) → {truncateHex(cmd.recipient, 10, 6)}
                  </div>
                )}
                {cmd.kind === 'SplitCoins' && (
                  <div className="text-slate-600 dark:text-slate-300">
                    Coin {truncateHex(cmd.coinObjectId, 8, 6)} → [{cmd.amounts.map(formatMist).join(', ')}] MIST
                  </div>
                )}
                {cmd.kind === 'MergeCoins' && (
                  <div className="text-slate-600 dark:text-slate-300">
                    Merge {cmd.sourceCoinIds.length} coin(s) into {truncateHex(cmd.destinationCoinId, 8, 6)}
                  </div>
                )}
                {cmd.kind === 'Publish' && (
                  <div className="text-slate-600 dark:text-slate-300">
                    Move package bytecode ({cmd.sourceCode.length} chars source)
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <ObjectRefList title="Created Objects" ids={tx.createdObjectIds} onNavigate={onNavigate} />
        <ObjectRefList title="Mutated Objects" ids={tx.mutatedObjectIds} onNavigate={onNavigate} />
      </div>

      {tx.events.length > 0 && (
        <div className="space-y-2.5">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Events Emitted ({tx.events.length})
          </h3>
          <div className="space-y-2">
            {tx.events.map((ev) => (
              <div
                key={ev.id}
                className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs"
              >
                <div className="font-mono font-medium text-slate-900 dark:text-slate-100 mb-1.5">
                  {shortTypeName(ev.type)}
                </div>
                <pre className="font-mono text-[11px] text-slate-600 dark:text-slate-300 overflow-x-auto">
                  {JSON.stringify(ev.parsedJson, null, 2)}
                </pre>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function ObjectRefList({
  title,
  ids,
  onNavigate,
}: {
  title: string;
  ids: string[];
  onNavigate: (next: InspectorTarget) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
        {title} ({ids.length})
      </div>
      {ids.length === 0 ? (
        <div className="text-xs text-slate-400 dark:text-slate-500">None</div>
      ) : (
        <div className="space-y-1">
          {ids.map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => onNavigate({ kind: 'object', id })}
              className="flex items-center justify-between w-full px-2.5 py-1.5 text-xs font-mono text-sky-600 dark:text-sky-400 hover:bg-slate-50 dark:hover:bg-slate-800 rounded border border-slate-200 dark:border-slate-800 transition-colors cursor-pointer"
            >
              <span>{truncateHex(id, 12, 8)}</span>
              <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function ObjectDetailView({
  obj,
  onNavigate,
}: {
  obj: NebulaObject;
  onNavigate: (next: InspectorTarget) => void;
}) {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Version</div>
          <div className="text-sm font-mono font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
            v{obj.version}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Owner</div>
          <div className="text-sm font-medium text-slate-900 dark:text-slate-100 mt-1">
            {obj.owner.kind === 'AddressOwner' ? (
              <button
                type="button"
                onClick={() =>
                  onNavigate({
                    kind: 'address',
                    id: (obj.owner as { kind: 'AddressOwner'; address: string }).address,
                  })
                }
                className="font-mono text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
              >
                {formatOwnerShort(obj.owner)}
              </button>
            ) : (
              formatOwnerShort(obj.owner)
            )}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Storage Rebate</div>
          <div className="text-sm font-mono text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
            {formatMist(obj.storageRebate)} MIST
          </div>
        </div>
      </div>

      <div className="space-y-2 text-xs">
        <div className="text-slate-500 dark:text-slate-400">Move Type</div>
        <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 font-mono text-slate-800 dark:text-slate-200 break-all">
          {obj.type}
        </div>
      </div>

      <div className="space-y-2 text-xs">
        <div className="text-slate-500 dark:text-slate-400">Previous Transaction</div>
        <button
          type="button"
          onClick={() => onNavigate({ kind: 'transaction', id: obj.previousTransaction })}
          className="font-mono text-sky-600 dark:text-sky-400 hover:underline cursor-pointer break-all text-left"
        >
          {obj.previousTransaction}
        </button>
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Struct Fields</h3>
        <pre className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-xs text-slate-800 dark:text-slate-200 overflow-x-auto">
          {JSON.stringify(obj.fields, null, 2)}
        </pre>
      </div>
    </div>
  );
}

function PackageDetailView({
  pkg,
  onNavigate,
  onOpenInStudio,
}: {
  pkg: MovePackage;
  onNavigate: (next: InspectorTarget) => void;
  onOpenInStudio?: (pkgId: string) => void;
}) {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div className="text-xs text-slate-500 dark:text-slate-400">
          Published by{' '}
          <button
            type="button"
            onClick={() => onNavigate({ kind: 'address', id: pkg.publisher })}
            className="font-mono text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
          >
            {truncateHex(pkg.publisher, 8, 6)}
          </button>{' '}
          · {pkg.modules.length} module(s)
        </div>
        {onOpenInStudio && (
          <button
            type="button"
            onClick={() => onOpenInStudio(pkg.packageId)}
            className="px-3 py-1.5 text-xs font-medium bg-sky-600 text-white rounded-lg hover:bg-sky-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Invoke in Move Studio
          </button>
        )}
      </div>

      {pkg.modules.map((mod) => (
        <div key={mod.name} className="space-y-3">
          <h3 className="text-sm font-semibold font-mono text-slate-900 dark:text-slate-100">
            Module: {mod.name}
          </h3>
          <div className="space-y-2">
            {mod.functions.map((fn) => (
              <div
                key={fn.name}
                className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-mono"
              >
                <span className="text-sky-700 dark:text-sky-400">{fn.visibility} fun</span>{' '}
                <span className="font-semibold text-slate-900 dark:text-slate-100">{fn.name}</span>(
                {fn.params.map((p) => `${p.name}: ${p.type}`).join(', ')})
              </div>
            ))}
          </div>
        </div>
      ))}

      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Move Source</h3>
        <pre className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-xs text-slate-800 dark:text-slate-200 overflow-x-auto max-h-80">
          {pkg.sourceCode}
        </pre>
      </div>
    </div>
  );
}

function CheckpointDetailView({
  cp,
  onNavigate,
}: {
  cp: Checkpoint;
  onNavigate: (next: InspectorTarget) => void;
}) {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Epoch</div>
          <div className="text-sm font-mono font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
            {cp.epoch}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Total Network Txs</div>
          <div className="text-sm font-mono font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
            {cp.networkTotalTransactions.toLocaleString()}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">BFT Quorum</div>
          <div className="text-sm font-mono font-semibold text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">
            {cp.quorumVotesBps ? `${(cp.quorumVotesBps / 100).toFixed(2)}%` : '100.00%'}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Timestamp</div>
          <div className="text-sm text-slate-900 dark:text-slate-100 mt-1">
            {formatTimeAgo(cp.timestamp)}
          </div>
        </div>
      </div>

      <div className="space-y-2 text-xs">
        <div className="text-slate-500 dark:text-slate-400">Checkpoint Digest</div>
        <div className="font-mono text-slate-800 dark:text-slate-200 break-all">{cp.digest}</div>
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Included Transactions ({cp.transactions.length})
        </h3>
        {cp.transactions.length === 0 ? (
          <div className="text-xs text-slate-500 dark:text-slate-400">
            Consensus commit prologue checkpoint (no user PTBs in this round).
          </div>
        ) : (
          <div className="space-y-1.5">
            {cp.transactions.map((digest) => (
              <button
                key={digest}
                type="button"
                onClick={() => onNavigate({ kind: 'transaction', id: digest })}
                className="flex items-center justify-between w-full px-3 py-2 text-xs font-mono text-sky-600 dark:text-sky-400 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer"
              >
                <span>{digest}</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function AddressDetailView({
  summary,
  onNavigate,
}: {
  summary: AddressSummaryData;
  onNavigate: (next: InspectorTarget) => void;
}) {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-3 gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">NEB Balance</div>
          <div className="text-lg font-mono font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
            {formatNeb(summary.totalBalanceMist)} NEB
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Coin Objects</div>
          <div className="text-lg font-mono font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
            {summary.coinCount}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Total Objects</div>
          <div className="text-lg font-mono font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
            {summary.ownedObjects.length}
          </div>
        </div>
      </div>

      <div className="space-y-2.5">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Owned Objects ({summary.ownedObjects.length})
        </h3>
        {summary.ownedObjects.length === 0 ? (
          <div className="text-xs text-slate-500 dark:text-slate-400">No objects owned on this network.</div>
        ) : (
          <div className="space-y-2">
            {summary.ownedObjects.map((obj) => (
              <button
                key={obj.objectId}
                type="button"
                onClick={() => onNavigate({ kind: 'object', id: obj.objectId })}
                className="flex items-center justify-between w-full p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-left transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-xs font-mono font-medium text-sky-600 dark:text-sky-400 truncate">
                    {truncateHex(obj.objectId, 12, 8)}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {shortTypeName(obj.type)} · v{obj.version}
                  </div>
                </div>
                {obj.type === '0x2::coin::Coin<0x2::neb::NEB>' && (
                  <div className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 shrink-0 tabular-nums">
                    {formatNeb(Number(obj.fields.balance || 0))} NEB
                  </div>
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-2.5">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Recent Transactions ({summary.transactions.length})
        </h3>
        {summary.transactions.length === 0 ? (
          <div className="text-xs text-slate-500 dark:text-slate-400">No transactions yet.</div>
        ) : (
          <div className="space-y-1.5">
            {summary.transactions.slice(0, 15).map((tx) => (
              <button
                key={tx.digest}
                type="button"
                onClick={() => onNavigate({ kind: 'transaction', id: tx.digest })}
                className="flex items-center justify-between w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer"
              >
                <span className="font-mono text-sky-600 dark:text-sky-400">{truncateHex(tx.digest, 12, 8)}</span>
                <span className="text-slate-500 dark:text-slate-400">
                  {tx.kind} · {formatTimeAgo(tx.timestamp)}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
