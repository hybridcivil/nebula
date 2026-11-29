import { useEffect, useMemo, useState } from 'react';
import { Code2, Play, Rocket, Terminal } from 'lucide-react';
import type {
  MoveCompileResult,
  MovePackage,
  MoveTemplate,
  NebulaObject,
  NebulaTransaction,
  NetworkId,
  WalletAccount,
} from '../shared/nebulaTypes';
import type { InspectorTarget } from './EntityInspector';
import { formatNeb, shortTypeName, truncateHex } from '../utils/format';
import { executeSignedPtb } from '../utils/webCryptoWallet';

interface MoveStudioViewProps {
  network: NetworkId;
  templates: MoveTemplate[];
  packages: MovePackage[];
  objects: NebulaObject[];
  activeWallet: WalletAccount | null;
  selectedPackageId: string | null;
  onSelectPackageId: (pkgId: string | null) => void;
  onTxExecuted: (tx: NebulaTransaction) => void;
  onInspect: (target: InspectorTarget) => void;
  onOpenWalletTab?: () => void;
}

export function MoveStudioView({
  network,
  templates,
  packages,
  objects,
  activeWallet,
  selectedPackageId,
  onSelectPackageId,
  onTxExecuted,
  onInspect,
  onOpenWalletTab,
}: MoveStudioViewProps) {
  const [sourceCode, setSourceCode] = useState<string>('');
  const [activeTemplateId, setActiveTemplateId] = useState<string>('');
  const [compileResult, setCompileResult] = useState<MoveCompileResult | null>(null);
  const [compiling, setCompiling] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);

  // Function invoker state
  const [selectedModuleName, setSelectedModuleName] = useState<string>('');
  const [selectedFnName, setSelectedFnName] = useState<string>('');
  const [fnArgs, setFnArgs] = useState<Record<string, string>>({});
  const [calling, setCalling] = useState(false);
  const [callError, setCallError] = useState<string | null>(null);
  const [lastTx, setLastTx] = useState<NebulaTransaction | null>(null);

  useEffect(() => {
    if (!sourceCode && templates.length > 0) {
      setSourceCode(templates[0].sourceCode);
      setActiveTemplateId(templates[0].id);
    }
  }, [templates, sourceCode]);

  const userPackages = useMemo(
    () => packages.filter((p) => !p.packageId.endsWith('000001') && !p.packageId.endsWith('000002')),
    [packages]
  );

  const activePackage = useMemo(() => {
    if (selectedPackageId) {
      return packages.find((p) => p.packageId === selectedPackageId) || userPackages[0] || packages[0] || null;
    }
    return userPackages[0] || packages[0] || null;
  }, [packages, userPackages, selectedPackageId]);

  useEffect(() => {
    if (!activePackage) return;
    const firstMod = activePackage.modules[0];
    if (firstMod) {
      setSelectedModuleName(firstMod.name);
      const entryFn = firstMod.functions.find((f) => f.visibility.includes('entry')) || firstMod.functions[0];
      setSelectedFnName(entryFn?.name || '');
      setFnArgs({});
    }
  }, [activePackage?.packageId]);

  const activeModule = useMemo(
    () => activePackage?.modules.find((m) => m.name === selectedModuleName) || activePackage?.modules[0] || null,
    [activePackage, selectedModuleName]
  );

  const activeFn = useMemo(
    () => activeModule?.functions.find((f) => f.name === selectedFnName) || activeModule?.functions[0] || null,
    [activeModule, selectedFnName]
  );

  const handleCompile = async () => {
    setCompiling(true);
    setPublishError(null);
    try {
      const res = await fetch('/api/move/compile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceCode }),
      });
      const json = (await res.json()) as MoveCompileResult;
      setCompileResult(json);
    } finally {
      setCompiling(false);
    }
  };

  const handlePublish = async () => {
    if (!activeWallet) return;
    setPublishing(true);
    setPublishError(null);
    try {
      const { ok, data } = await executeSignedPtb({
        network,
        sender: activeWallet.address,
        commands: [{ kind: 'Publish', sourceCode }],
      });
      if (!ok) {
        throw new Error(data.error || 'Publish failed');
      }
      const tx = data as NebulaTransaction;
      setLastTx(tx);
      onTxExecuted(tx);
      const publishedEvt = tx.events.find((e) => e.type.includes('PackagePublished'));
      if (publishedEvt && typeof publishedEvt.parsedJson.package_id === 'string') {
        onSelectPackageId(publishedEvt.parsedJson.package_id);
      }
    } catch (err) {
      setPublishError(err instanceof Error ? err.message : 'Publish failed');
    } finally {
      setPublishing(false);
    }
  };

  const handleInvoke = async () => {
    if (!activeWallet || !activePackage || !activeModule || !activeFn) return;
    setCalling(true);
    setCallError(null);
    try {
      const nonCtxParams = activeFn.params.filter((p) => !p.isTxContext);
      const args = nonCtxParams.map((p) => {
        const raw = fnArgs[p.name] ?? '';
        if (p.type.includes('u64') || p.type.includes('u128') || p.type.includes('u8')) {
          return Number(raw || 0);
        }
        if (p.type === 'bool') {
          return raw === 'true';
        }
        return raw;
      });

      const { ok, data } = await executeSignedPtb({
        network,
        sender: activeWallet.address,
        commands: [
          {
            kind: 'MoveCall',
            packageId: activePackage.packageId,
            module: activeModule.name,
            function: activeFn.name,
            typeArgs: [],
            args,
          },
        ],
      });
      if (data && data.digest) {
        const tx = data as NebulaTransaction;
        setLastTx(tx);
        onTxExecuted(tx);
        if (tx.status === 'failure') {
          setCallError(tx.error || 'Move VM aborted execution');
        }
      } else if (!ok) {
        throw new Error(data.error || 'Move call failed');
      }
    } catch (err) {
      setCallError(err instanceof Error ? err.message : 'Move call failed');
    } finally {
      setCalling(false);
    }
  };

  // Suggest matching objects for &mut / & parameters
  const getMatchingObjects = (paramType: string): NebulaObject[] => {
    const cleanType = paramType.replace(/^&(?:mut\s+)?/, '').trim();
    return objects.filter((obj) => {
      if (obj.type === 'package') return false;
      if (cleanType.includes('Coin')) return obj.type.includes('::coin::Coin');
      const structName = cleanType.split('::').pop() || cleanType;
      return obj.type.endsWith(`::${structName}`) || obj.type.includes(`::${structName}<`);
    });
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left: Templates & Deployed Packages */}
      <div className="xl:col-span-3 space-y-5">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-900 dark:text-slate-100">
            Move Contract Templates
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {templates.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => {
                  setSourceCode(tpl.sourceCode);
                  setActiveTemplateId(tpl.id);
                  setCompileResult(null);
                  setPublishError(null);
                }}
                className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                  activeTemplateId === tpl.id
                    ? 'bg-sky-50/80 dark:bg-sky-950/30'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                }`}
              >
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {tpl.name}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {tpl.category}
                </div>
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-900 dark:text-slate-100">
            Deployed on {network} ({packages.length})
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-80 overflow-y-auto">
            {packages.map((pkg) => (
              <button
                key={pkg.packageId}
                type="button"
                onClick={() => onSelectPackageId(pkg.packageId)}
                className={`w-full text-left px-4 py-2.5 transition-colors cursor-pointer ${
                  activePackage?.packageId === pkg.packageId
                    ? 'bg-sky-50/80 dark:bg-sky-950/30'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                }`}
              >
                <div className="text-xs font-mono font-medium text-sky-600 dark:text-sky-400 truncate">
                  {truncateHex(pkg.packageId, 10, 6)}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                  {pkg.modules.map((m) => m.name).join(', ')}
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Center: Move IDE Editor & Compiler */}
      <div className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
            <Code2 className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            <span>Move Source Editor</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCompile}
              disabled={compiling}
              className="px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              {compiling ? 'Compiling...' : 'Compile'}
            </button>
            <button
              type="button"
              onClick={handlePublish}
              disabled={publishing || !activeWallet}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-sky-600 text-white rounded-lg hover:bg-sky-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Rocket className="w-3.5 h-3.5" />
              <span>{publishing ? 'Publishing...' : `Publish to ${network}`}</span>
            </button>
          </div>
        </div>

        <textarea
          value={sourceCode}
          onChange={(e) => {
            setSourceCode(e.target.value);
            setActiveTemplateId('');
          }}
          spellCheck={false}
          className="w-full h-[460px] p-4 font-mono text-xs leading-relaxed bg-slate-950 text-slate-100 focus:outline-none resize-y"
        />

        {/* Compiler Output & Publish Feedback */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs">
          {!activeWallet && (
            <div className="p-2.5 rounded-lg border border-amber-200 dark:border-amber-900/50 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200 flex items-center justify-between gap-2">
              <span>Connect or create a wallet to sign &amp; publish contracts.</span>
              {onOpenWalletTab && (
                <button
                  type="button"
                  onClick={onOpenWalletTab}
                  className="font-semibold text-sky-700 dark:text-sky-300 hover:underline cursor-pointer whitespace-nowrap shrink-0"
                >
                  Open Wallet
                </button>
              )}
            </div>
          )}
          {publishError && (
            <div className="p-2.5 rounded-lg border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 font-mono">
              {publishError}
            </div>
          )}

          {compileResult && (
            <div className="space-y-2">
              {compileResult.success ? (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-emerald-600 dark:text-emerald-400 font-medium">
                    <span>
                      Compiled {compileResult.modules.length} module(s) cleanly
                    </span>
                    <span className="font-mono tabular-nums">
                      Est. Gas {formatNeb(compileResult.estimatedGas, 4)} NEB
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    Bytecode: {compileResult.bytecodeHex}
                  </div>
                </div>
              ) : (
                <div className="space-y-1">
                  {compileResult.errors.map((err, i) => (
                    <div key={i} className="text-red-600 dark:text-red-400 font-mono">
                      Line {err.line}: {err.message}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {!compileResult && !publishError && (
            <div className="text-slate-500 dark:text-slate-400">
              Compile to verify Move abilities (`key`, `store`, `copy`, `drop`) and generate bytecode, or publish directly as an immutable package.
            </div>
          )}
        </div>
      </div>

      {/* Right: Contract ABI & Live Function Invoker */}
      <div className="xl:col-span-4 space-y-5">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <Terminal className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              <span>Invoke Entry Function</span>
            </div>
            {activePackage && (
              <button
                type="button"
                onClick={() => onInspect({ kind: 'package', id: activePackage.packageId })}
                className="text-xs font-mono text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
              >
                {truncateHex(activePackage.packageId, 8, 4)}
              </button>
            )}
          </div>

          {activePackage ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Module
                  </label>
                  <select
                    value={selectedModuleName}
                    onChange={(e) => {
                      const modName = e.target.value;
                      setSelectedModuleName(modName);
                      const mod = activePackage.modules.find((m) => m.name === modName);
                      setSelectedFnName(mod?.functions[0]?.name || '');
                      setFnArgs({});
                    }}
                    className="w-full px-2.5 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  >
                    {activePackage.modules.map((m) => (
                      <option key={m.name} value={m.name}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Function
                  </label>
                  <select
                    value={selectedFnName}
                    onChange={(e) => {
                      setSelectedFnName(e.target.value);
                      setFnArgs({});
                    }}
                    className="w-full px-2.5 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  >
                    {(activeModule?.functions || []).map((f) => (
                      <option key={f.name} value={f.name}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {activeFn && (
                <div className="space-y-3">
                  {activeFn.params
                    .filter((p) => !p.isTxContext)
                    .map((p) => {
                      const isObjRef = p.type.includes('&');
                      const suggestions = isObjRef ? getMatchingObjects(p.type) : [];
                      return (
                        <div key={p.name} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <label className="font-mono font-medium text-slate-800 dark:text-slate-200">
                              {p.name}
                            </label>
                            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              {p.type}
                            </span>
                          </div>
                          {suggestions.length > 0 && (
                            <select
                              value={fnArgs[p.name] || ''}
                              onChange={(e) =>
                                setFnArgs((prev) => ({ ...prev, [p.name]: e.target.value }))
                              }
                              className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200"
                            >
                              <option value="">Select matching on-chain object...</option>
                              {suggestions.map((obj) => (
                                <option key={obj.objectId} value={obj.objectId}>
                                  {truncateHex(obj.objectId, 8, 6)} ({shortTypeName(obj.type)} · v{obj.version})
                                </option>
                              ))}
                            </select>
                          )}
                          <input
                            type="text"
                            value={fnArgs[p.name] || ''}
                            onChange={(e) =>
                              setFnArgs((prev) => ({ ...prev, [p.name]: e.target.value }))
                            }
                            placeholder={
                              p.type === 'address'
                                ? activeWallet?.address || '0x...'
                                : p.type === 'bool'
                                  ? 'true or false'
                                  : isObjRef
                                    ? '0x... object ID'
                                    : `Enter ${p.type} value`
                            }
                            className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                          />
                        </div>
                      );
                    })}

                  {activeFn.params.filter((p) => !p.isTxContext).length === 0 && (
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      This entry function takes only `&mut TxContext`.
                    </div>
                  )}

                  {callError && (
                    <div className="p-2.5 rounded-lg border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 text-xs font-mono text-red-700 dark:text-red-300">
                      {callError}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={handleInvoke}
                    disabled={calling || !activeWallet}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium bg-slate-900 dark:bg-sky-600 text-white rounded-lg hover:bg-slate-800 dark:hover:bg-sky-700 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{calling ? 'Executing Move Call...' : 'Execute MoveCall'}</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Publish or select a Move package to inspect and invoke functions.
            </div>
          )}
        </div>

        {/* Last Execution Receipt */}
        {lastTx && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                Transaction Receipt
              </span>
              <span
                className={
                  lastTx.status === 'success'
                    ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                    : 'text-red-600 dark:text-red-400 font-medium'
                }
              >
                {lastTx.status === 'success' ? 'Success' : 'Aborted'}
              </span>
            </div>
            <div className="text-slate-500 dark:text-slate-400">
              {lastTx.executionPath} · Gas {formatNeb(lastTx.gas.netGasUsed, 5)} NEB ·{' '}
              {lastTx.createdObjectIds.length} created · {lastTx.mutatedObjectIds.length} mutated
            </div>
            <button
              type="button"
              onClick={() => onInspect({ kind: 'transaction', id: lastTx.digest })}
              className="w-full py-2 text-center font-mono text-sky-600 dark:text-sky-400 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Inspect {truncateHex(lastTx.digest, 10, 6)}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
