import { ArrowRight } from 'lucide-react';
import type {
  Checkpoint,
  MovePackage,
  NebulaTransaction,
  NetworkMetrics,
} from '../shared/nebulaTypes';
import type { InspectorTarget } from './EntityInspector';
import { formatNeb, formatTimeAgo, truncateHex } from '../utils/format';

interface OverviewViewProps {
  metrics: NetworkMetrics | null;
  checkpoints: Checkpoint[];
  transactions: NebulaTransaction[];
  packages: MovePackage[];
  onInspect: (target: InspectorTarget) => void;
  onNavigateTab: (tab: 'explorer' | 'studio' | 'ptb' | 'wallet') => void;
}

export function OverviewView({
  metrics,
  checkpoints,
  transactions,
  packages,
  onInspect,
  onNavigateTab,
}: OverviewViewProps) {
  if (!metrics) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-28 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse"
            />
          ))}
        </div>
        <div className="h-64 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Primary Network Metrics Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Current Epoch</div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-semibold font-mono text-slate-900 dark:text-slate-100 tabular-nums">
              {metrics.epoch}
            </span>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              {metrics.epochProgressPct}% elapsed
            </span>
          </div>
          <div className="mt-3 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-sky-600 rounded-full transition-all duration-300"
              style={{ width: `${metrics.epochProgressPct}%` }}
            />
          </div>
        </div>

        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Checkpoint Height</div>
          <div className="mt-2 text-2xl font-semibold font-mono text-slate-900 dark:text-slate-100 tabular-nums">
            {metrics.checkpointHeight.toLocaleString()}
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Chain ID {metrics.chainId} · {metrics.activeValidators} active validators
          </div>
        </div>

        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Transactions</div>
          <div className="mt-2 text-2xl font-semibold font-mono text-slate-900 dark:text-slate-100 tabular-nums">
            {metrics.totalTransactions.toLocaleString()}
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {metrics.totalObjects.toLocaleString()} live objects · {packages.length} Move packages
          </div>
        </div>

        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Throughput & Reference Gas</div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-semibold font-mono text-slate-900 dark:text-slate-100 tabular-nums">
              {metrics.tps.toLocaleString()} TPS
            </span>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              {metrics.referenceGasPrice} MIST
            </span>
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {(metrics.totalStakedNeb / 1_000_000).toFixed(1)}M NEB staked
          </div>
        </div>
      </section>

      {/* NEB Supply Economics Strip */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              NEB Native Supply &amp; Cap Accounting
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Live circulating supply derived from Coin&lt;NEB&gt; objects and validator staking pools, strictly bounded by max supply.
            </p>
          </div>
          <div className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
            {((metrics.currentSupplyNeb / Math.max(1, metrics.maxSupplyNeb)) * 100).toFixed(2)}% of max cap utilized
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 pt-4">
          <div>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Current / Total Supply
            </div>
            <div className="mt-1.5 text-lg font-semibold font-mono text-slate-900 dark:text-slate-100 tabular-nums">
              {metrics.currentSupplyNeb.toLocaleString()} NEB
            </div>
          </div>
          <div>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Max Supply Cap
            </div>
            <div className="mt-1.5 text-lg font-semibold font-mono text-slate-900 dark:text-slate-100 tabular-nums">
              {metrics.maxSupplyNeb.toLocaleString()} NEB
            </div>
          </div>
          <div>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Cumulative Minted
            </div>
            <div className="mt-1.5 text-lg font-semibold font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
              +{metrics.totalMintedNeb.toLocaleString()} NEB
            </div>
          </div>
          <div>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Cumulative Burned
            </div>
            <div className="mt-1.5 text-lg font-semibold font-mono text-amber-600 dark:text-amber-400 tabular-nums">
              -{metrics.totalBurnedNeb.toLocaleString()} NEB
            </div>
          </div>
        </div>
      </section>

      {/* Dual-Path Object Execution & Developer Entry Points */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Object-Centric Dual Execution Engine
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 max-w-2xl">
              Transactions touching only owned objects finalize via Byzantine consistent broadcast without waiting for global consensus. Shared-object transactions route through Nebula DAG ordering.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigateTab('studio')}
              className="px-4 py-2 text-xs font-medium bg-sky-600 text-white rounded-lg hover:bg-sky-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Open Move Studio
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('ptb')}
              className="px-4 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Compose PTB
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-5">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                01. Owned-Object Fast Path
              </span>
              <span className="text-xs font-mono text-emerald-600 dark:text-emerald-400">
                Consistent Broadcast
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Applies to <span className="font-mono text-slate-800 dark:text-slate-200">SplitCoins</span>,{' '}
              <span className="font-mono text-slate-800 dark:text-slate-200">MergeCoins</span>,{' '}
              <span className="font-mono text-slate-800 dark:text-slate-200">TransferObjects</span>, and Move calls operating on single-owner objects.
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                02. Shared-Object Consensus
              </span>
              <span className="text-xs font-mono text-sky-600 dark:text-sky-400">
                Nebula DAG Ordering
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Applies to shared registries like AMM pools, NFT Forges, and DAO governance proposals. Validators commit deterministic causal order before checkpoint finality.
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                03. Persistent Node &amp; RPC
              </span>
              <span className="text-xs font-mono text-slate-600 dark:text-slate-400">
                POST /rpc/{metrics.network}
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              SQLite WAL ledger persistence paired with a JSON-RPC 2.0 interface supporting{' '}
              <span className="font-mono text-slate-800 dark:text-slate-200">nebula_getObject</span>,{' '}
              <span className="font-mono text-slate-800 dark:text-slate-200">nebula_getBalance</span>, and client-signed Ed25519 transactions.
            </p>
          </div>
        </div>
      </section>

      {/* Live Checkpoints & Recent Transactions Split */}
      <section className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Recent Checkpoints */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Recent Checkpoints
            </h2>
            <button
              type="button"
              onClick={() => onNavigateTab('explorer')}
              className="inline-flex items-center gap-1 text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>View Explorer</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {checkpoints.slice(0, 8).map((cp) => (
              <button
                key={cp.sequenceNumber}
                type="button"
                onClick={() => onInspect({ kind: 'checkpoint', id: String(cp.sequenceNumber) })}
                className="w-full flex items-center justify-between px-5 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-sm font-mono font-medium text-sky-600 dark:text-sky-400 tabular-nums">
                    #{cp.sequenceNumber.toLocaleString()}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    Digest {truncateHex(cp.digest, 10, 6)} · Epoch {cp.epoch}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-xs font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                    {cp.transactions.length > 0 ? `${cp.transactions.length} tx` : 'Prologue'}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                    {formatTimeAgo(cp.timestamp)}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Recent Transactions */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Recent Transactions
            </h2>
            <button
              type="button"
              onClick={() => onNavigateTab('explorer')}
              className="inline-flex items-center gap-1 text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>All Transactions</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {transactions.slice(0, 8).map((tx) => (
              <button
                key={tx.digest}
                type="button"
                onClick={() => onInspect({ kind: 'transaction', id: tx.digest })}
                className="w-full flex items-center justify-between px-5 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
              >
                <div className="min-w-0 pr-4">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-mono font-medium text-sky-600 dark:text-sky-400 truncate">
                      {truncateHex(tx.digest, 10, 6)}
                    </span>
                    <span
                      className={`text-xs font-medium ${
                        tx.status === 'success'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {tx.status === 'success' ? 'Success' : 'Failed'}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {tx.kind} · {tx.executionPath} · From {truncateHex(tx.sender, 6, 4)}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-xs font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                    {formatNeb(tx.gas.netGasUsed, 5)} NEB
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                    {formatTimeAgo(tx.timestamp)}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
