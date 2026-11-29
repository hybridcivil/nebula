import { useMemo, useState } from 'react';
import type {
  Checkpoint,
  MovePackage,
  NebulaObject,
  NebulaTransaction,
  ValidatorInfo,
} from '../shared/nebulaTypes';
import type { InspectorTarget } from './EntityInspector';
import {
  formatMist,
  formatNeb,
  formatOwnerShort,
  formatTimeAgo,
  shortTypeName,
  truncateHex,
} from '../utils/format';

type ExplorerSection = 'transactions' | 'objects' | 'packages' | 'checkpoints' | 'validators';

interface ExplorerViewProps {
  transactions: NebulaTransaction[];
  objects: NebulaObject[];
  packages: MovePackage[];
  checkpoints: Checkpoint[];
  validators: ValidatorInfo[];
  onInspect: (target: InspectorTarget) => void;
  onOpenInStudio: (pkgId: string) => void;
}

export function ExplorerView({
  transactions,
  objects,
  packages,
  checkpoints,
  validators,
  onInspect,
  onOpenInStudio,
}: ExplorerViewProps) {
  const [section, setSection] = useState<ExplorerSection>('transactions');
  const [txFilter, setTxFilter] = useState<'all' | 'FastPath' | 'Consensus' | 'Publish'>('all');
  const [objFilter, setObjFilter] = useState<'all' | 'coin' | 'shared' | 'custom'>('all');
  const [filterText, setFilterText] = useState('');

  const filteredTransactions = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (txFilter === 'FastPath' && tx.executionPath !== 'FastPath') return false;
      if (txFilter === 'Consensus' && tx.executionPath !== 'Consensus') return false;
      if (txFilter === 'Publish' && !tx.commands.some((c) => c.kind === 'Publish')) return false;
      if (!q) return true;
      return (
        tx.digest.toLowerCase().includes(q) ||
        tx.sender.toLowerCase().includes(q) ||
        tx.kind.toLowerCase().includes(q)
      );
    });
  }, [transactions, txFilter, filterText]);

  const filteredObjects = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return objects.filter((obj) => {
      if (obj.type === 'package') return false;
      if (objFilter === 'coin' && !obj.type.includes('::coin::Coin')) return false;
      if (objFilter === 'shared' && obj.owner.kind !== 'Shared') return false;
      if (objFilter === 'custom' && (obj.type.includes('::coin::Coin') || obj.type.startsWith('0x2::'))) return false;
      if (!q) return true;
      return obj.objectId.toLowerCase().includes(q) || obj.type.toLowerCase().includes(q);
    });
  }, [objects, objFilter, filterText]);

  return (
    <div className="space-y-6">
      {/* Sub-navigation & Live Filter */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto">
          {(
            [
              ['transactions', `Transactions (${transactions.length})`],
              ['objects', `Objects (${objects.filter((o) => o.type !== 'package').length})`],
              ['packages', `Move Packages (${packages.length})`],
              ['checkpoints', `Checkpoints (${checkpoints.length})`],
              ['validators', `Validators (${validators.length})`],
            ] as [ExplorerSection, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setSection(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                section === key
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {(section === 'transactions' || section === 'objects') && (
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder={section === 'transactions' ? 'Filter by digest or sender...' : 'Filter by object ID or Move type...'}
            className="w-full md:w-72 px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
          />
        )}
      </div>

      {/* Transactions Table */}
      {section === 'transactions' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="flex items-center justify-between px-5 py-3 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-1">
              {(['all', 'FastPath', 'Consensus', 'Publish'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setTxFilter(f)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    txFilter === f
                      ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {f === 'all' ? 'All' : f}
                </button>
              ))}
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {filteredTransactions.length} results
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5">Digest</th>
                  <th className="py-3 px-4">Type / Commands</th>
                  <th className="py-3 px-4">Sender</th>
                  <th className="py-3 px-4">Execution Path</th>
                  <th className="py-3 px-4 text-right">Net Gas</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-5 text-right">Age</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {filteredTransactions.map((tx) => (
                  <tr
                    key={tx.digest}
                    onClick={() => onInspect({ kind: 'transaction', id: tx.digest })}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                  >
                    <td className="py-3 px-5 font-mono font-medium text-sky-600 dark:text-sky-400 whitespace-nowrap">
                      {truncateHex(tx.digest, 10, 6)}
                    </td>
                    <td className="py-3 px-4 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {tx.commands.length > 0
                        ? tx.commands.map((c) => c.kind).join(' + ')
                        : tx.kind}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {truncateHex(tx.sender, 6, 4)}
                    </td>
                    <td className="py-3 px-4 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {tx.executionPath}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-slate-900 dark:text-slate-100 whitespace-nowrap tabular-nums">
                      {formatNeb(tx.gas.netGasUsed, 5)} NEB
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={
                          tx.status === 'success'
                            ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                            : 'text-red-600 dark:text-red-400 font-medium'
                        }
                      >
                        {tx.status === 'success' ? 'Success' : 'Failed'}
                      </span>
                    </td>
                    <td className="py-3 px-5 text-right text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                      {formatTimeAgo(tx.timestamp)}
                    </td>
                  </tr>
                ))}
                {filteredTransactions.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                      No transactions match your current filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Objects Table */}
      {section === 'objects' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="flex items-center justify-between px-5 py-3 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-1">
              {(
                [
                  ['all', 'All Objects'],
                  ['coin', 'Coins'],
                  ['shared', 'Shared Objects'],
                  ['custom', 'NFTs & Move State'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setObjFilter(key)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    objFilter === key
                      ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {filteredObjects.length} objects
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5">Object ID</th>
                  <th className="py-3 px-4">Move Type</th>
                  <th className="py-3 px-4">Ownership</th>
                  <th className="py-3 px-4 text-right">Version</th>
                  <th className="py-3 px-5 text-right">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {filteredObjects.map((obj) => (
                  <tr
                    key={obj.objectId}
                    onClick={() => onInspect({ kind: 'object', id: obj.objectId })}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                  >
                    <td className="py-3 px-5 font-mono font-medium text-sky-600 dark:text-sky-400 whitespace-nowrap">
                      {truncateHex(obj.objectId, 10, 6)}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {shortTypeName(obj.type)}
                    </td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {formatOwnerShort(obj.owner)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-slate-900 dark:text-slate-100 whitespace-nowrap tabular-nums">
                      v{obj.version}
                    </td>
                    <td className="py-3 px-5 text-right text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                      {formatTimeAgo(obj.updatedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Move Packages Grid */}
      {section === 'packages' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {packages.map((pkg) => (
            <div
              key={pkg.packageId}
              className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col justify-between gap-4"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onInspect({ kind: 'package', id: pkg.packageId })}
                    className="text-sm font-mono font-semibold text-sky-600 dark:text-sky-400 hover:underline truncate cursor-pointer"
                  >
                    {truncateHex(pkg.packageId, 12, 8)}
                  </button>
                  <span className="text-xs font-mono text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
                    v{pkg.version}
                  </span>
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Publisher {truncateHex(pkg.publisher, 6, 4)} · {formatTimeAgo(pkg.publishedAt)}
                </div>
                <div className="mt-3 text-xs text-slate-700 dark:text-slate-300">
                  Modules:{' '}
                  <span className="font-mono">
                    {pkg.modules.map((m) => `${m.name} (${m.functions.length} fn)`).join(', ')}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => onInspect({ kind: 'package', id: pkg.packageId })}
                  className="px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Inspect ABI & Source
                </button>
                <button
                  type="button"
                  onClick={() => onOpenInStudio(pkg.packageId)}
                  className="px-3 py-1.5 text-xs font-medium bg-sky-600 text-white rounded-lg hover:bg-sky-700 transition-colors cursor-pointer"
                >
                  Call in Move Studio
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Checkpoints Table */}
      {section === 'checkpoints' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5">Sequence</th>
                  <th className="py-3 px-4">Digest</th>
                  <th className="py-3 px-4 text-right">Epoch</th>
                  <th className="py-3 px-4 text-right">Txs</th>
                  <th className="py-3 px-4 text-right">Computation Gas</th>
                  <th className="py-3 px-5 text-right">Age</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {checkpoints.map((cp) => (
                  <tr
                    key={cp.sequenceNumber}
                    onClick={() => onInspect({ kind: 'checkpoint', id: String(cp.sequenceNumber) })}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                  >
                    <td className="py-3 px-5 font-mono font-medium text-sky-600 dark:text-sky-400 whitespace-nowrap tabular-nums">
                      #{cp.sequenceNumber.toLocaleString()}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {truncateHex(cp.digest, 12, 8)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                      {cp.epoch}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                      {cp.transactions.length}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                      {formatMist(cp.gasSummary.computationCost)} MIST
                    </td>
                    <td className="py-3 px-5 text-right text-slate-500 dark:text-slate-400 tabular-nums">
                      {formatTimeAgo(cp.timestamp)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Validators Table */}
      {section === 'validators' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5">Validator</th>
                  <th className="py-3 px-4 text-right">Voting Power</th>
                  <th className="py-3 px-4 text-right">Staked NEB</th>
                  <th className="py-3 px-4 text-right">APY</th>
                  <th className="py-3 px-4 text-right">Commission</th>
                  <th className="py-3 px-4 text-right">Gas Quote</th>
                  <th className="py-3 px-5 text-right">DAG Rounds</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {validators.map((val) => (
                  <tr
                    key={val.address}
                    onClick={() => onInspect({ kind: 'address', id: val.address })}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                  >
                    <td className="py-3 px-5">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{val.name}</div>
                      <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {truncateHex(val.address, 8, 6)}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                      {(val.votingPower / 100).toFixed(2)}%
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                      {val.stakingPoolNeb.toLocaleString()}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                      {val.apy.toFixed(2)}%
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                      {val.commissionRate.toFixed(1)}%
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                      {val.gasPriceQuote} MIST
                    </td>
                    <td className="py-3 px-5 text-right font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                      {val.dagRoundsCommitted.toLocaleString()}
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
