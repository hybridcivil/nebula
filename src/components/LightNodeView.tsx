import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Laptop,
  RefreshCw,
  Send,
  Share2,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import type {
  Checkpoint,
  LightPeerNode,
  NebulaTransaction,
  NetworkId,
  ValidatorInfo,
  WalletAccount,
} from '../shared/nebulaTypes';
import type { InspectorTarget } from './EntityInspector';
import { useFirebase } from '../contexts/FirebaseContext';
import { subscribePublicPeers, upsertCloudPeer } from '../utils/firestoreSync';
import {
  type CheckpointVerificationResult,
  type PeerIdentity,
  executeSignedPtb,
  getOrCreatePeerIdentity,
  hasLocalSigningKey,
  signPeerHeartbeat,
  updatePeerLabel,
  verifyCheckpointCertificate,
} from '../utils/webCryptoWallet';
import { formatTimeAgo, truncateHex } from '../utils/format';

interface LightNodeViewProps {
  network: NetworkId;
  activeWallet: WalletAccount | null;
  onTxExecuted: (tx: NebulaTransaction) => Promise<void>;
  onInspect: (target: InspectorTarget) => void;
  onOpenWalletTab?: () => void;
}

interface LightSyncResponse {
  network: NetworkId;
  chainId: string;
  epoch: number;
  checkpointHeight: number;
  quorumThresholdBps: number;
  validators: ValidatorInfo[];
  checkpoints: Checkpoint[];
  peers: LightPeerNode[];
}

export function LightNodeView({
  network,
  activeWallet,
  onTxExecuted,
  onInspect,
  onOpenWalletTab,
}: LightNodeViewProps) {
  const [identity, setIdentity] = useState<PeerIdentity | null>(null);
  const [labelInput, setLabelInput] = useState('');
  const [autoSync, setAutoSync] = useState(true);
  const [syncing, setSyncing] = useState(false);

  const [bundle, setBundle] = useState<LightSyncResponse | null>(null);
  const [verifications, setVerifications] = useState<CheckpointVerificationResult[]>([]);
  const [nodePeers, setNodePeers] = useState<LightPeerNode[]>([]);
  const [cloudPeers, setCloudPeers] = useState<LightPeerNode[]>([]);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [shareMsg, setShareMsg] = useState<string | null>(null);

  const [sendRecipient, setSendRecipient] = useState('');
  const [sendAmount, setSendAmount] = useState('1.5');
  const [sendBusy, setSendBusy] = useState(false);
  const [sendStatus, setSendStatus] = useState<string | null>(null);

  const { user, authReady } = useFirebase();

  useEffect(() => {
    getOrCreatePeerIdentity().then((id) => {
      setIdentity(id);
      setLabelInput(id.label);
    });
  }, []);

  const runSyncAndVerify = useCallback(
    async (activeId: PeerIdentity) => {
      setSyncing(true);
      setSyncError(null);
      try {
        const res = await fetch(`/api/${network}/light-sync`);
        if (!res.ok) {
          throw new Error('Failed to fetch checkpoint bundle from node.');
        }
        const data = (await res.json()) as LightSyncResponse;
        setBundle(data);

        // Verify the latest 4 checkpoints locally with Ed25519 cryptography
        const targetCps = data.checkpoints.slice(0, 4);
        const results = await Promise.all(
          targetCps.map((cp) =>
            verifyCheckpointCertificate(
              network,
              cp,
              data.validators,
              data.quorumThresholdBps
            )
          )
        );
        setVerifications(results);

        const latestCp = data.checkpoints[0];
        const latestVer = results[0];
        if (latestCp && latestVer && latestVer.verified) {
          const { timestamp, signatureHex } = await signPeerHeartbeat({
            network,
            identity: activeId,
            verifiedCheckpoint: latestCp.sequenceNumber,
            verifiedDigest: latestCp.digest,
            verifiedQuorumBps: latestVer.verifiedBps,
          });

          const hbRes = await fetch(`/api/${network}/peers/heartbeat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              peerId: activeId.peerId,
              label: activeId.label,
              publicKeyHex: activeId.publicKeyHex,
              deviceType: activeId.deviceType,
              verifiedCheckpoint: latestCp.sequenceNumber,
              verifiedDigest: latestCp.digest,
              verifiedQuorumBps: latestVer.verifiedBps,
              timestamp,
              signatureHex,
            }),
          });
          if (hbRes.ok) {
            const hbData = (await hbRes.json()) as { peers: LightPeerNode[] };
            setNodePeers(hbData.peers);
          } else {
            setNodePeers(data.peers);
          }

          if (authReady && user && user.emailVerified) {
            void upsertCloudPeer({
              ownerUid: user.uid,
              peerId: activeId.peerId,
              label: activeId.label,
              publicKeyHex: activeId.publicKeyHex,
              deviceType: activeId.deviceType,
              network,
              verifiedCheckpoint: latestCp.sequenceNumber,
              verifiedDigest: latestCp.digest,
              verifiedQuorumBps: latestVer.verifiedBps,
              isPublic: true,
            }).catch(() => undefined);
          }
        } else {
          setNodePeers(data.peers);
        }
      } catch (err) {
        setSyncError(err instanceof Error ? err.message : 'Light sync failed.');
      } finally {
        setSyncing(false);
      }
    },
    [network, authReady, user]
  );

  useEffect(() => {
    if (!authReady || !user || !user.emailVerified) {
      setCloudPeers([]);
      return;
    }
    return subscribePublicPeers(network, (items) => setCloudPeers(items));
  }, [authReady, user, network]);

  useEffect(() => {
    if (!identity) return;
    runSyncAndVerify(identity);
    if (!autoSync) return;
    const timer = setInterval(() => {
      runSyncAndVerify(identity);
    }, 6000);
    return () => clearInterval(timer);
  }, [identity, autoSync, runSyncAndVerify]);

  const handleSaveLabel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!labelInput.trim()) return;
    const updated = await updatePeerLabel(labelInput);
    setIdentity(updated);
    await runSyncAndVerify(updated);
  };

  const handleInviteFriend = async () => {
    const shareUrl = window.location.origin;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: 'Nebula Network — Mobile Light Node',
          text: `Join our Nebula ${network} test network as a verified Light Node & wallet:`,
          url: shareUrl,
        });
        setShareMsg('Share sheet opened.');
        return;
      } catch {
        // Fallback to clipboard copy
      }
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      setShareMsg('App link copied — share with your friends to join.');
    } catch {
      setShareMsg(`Share this URL: ${shareUrl}`);
    }
  };

  const handleCopyAddress = async () => {
    if (!activeWallet) return;
    try {
      await navigator.clipboard.writeText(activeWallet.address);
      setShareMsg('Wallet address copied.');
    } catch {
      setShareMsg(activeWallet.address);
    }
  };

  const handleQuickSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWallet) return;
    setSendBusy(true);
    setSendStatus(null);
    try {
      const amountNum = Number(sendAmount);
      if (!sendRecipient.trim().startsWith('0x') || !Number.isFinite(amountNum) || amountNum <= 0) {
        throw new Error('Enter a valid 0x... friend address and positive NEB amount.');
      }
      const { ok, data } = await executeSignedPtb({
        network,
        sender: activeWallet.address,
        commands: [
          {
            kind: 'MoveCall',
            packageId: '0x' + '2'.padStart(64, '0'),
            module: 'neb',
            function: 'transfer_neb',
            typeArgs: [],
            args: [sendRecipient.trim(), amountNum],
          },
        ],
      });
      if (!ok) {
        throw new Error(data.error || data.status || 'Transfer failed.');
      }
      await onTxExecuted(data as NebulaTransaction);
      setSendStatus(`Sent ${amountNum} NEB · Tx ${truncateHex(data.digest, 8, 6)}`);
      setSendRecipient('');
    } catch (err) {
      setSendStatus(err instanceof Error ? err.message : 'Transfer failed.');
    } finally {
      setSendBusy(false);
    }
  };

  const peers = (() => {
    const map = new Map<string, LightPeerNode>();
    for (const p of nodePeers) {
      map.set(p.peerId, p);
    }
    for (const cp of cloudPeers) {
      const existing = map.get(cp.peerId);
      if (!existing || cp.lastSeenAt > existing.lastSeenAt) {
        map.set(cp.peerId, cp);
      }
    }
    return Array.from(map.values()).sort((a, b) => b.lastSeenAt - a.lastSeenAt);
  })();

  const latestVer = verifications[0] || null;
  const now = Date.now();
  const onlineCount = peers.filter((p) => now - p.lastSeenAt < 30_000).length;

  return (
    <div className="space-y-6">
      {/* Device Identity & Invite Strip */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-lg bg-sky-50 dark:bg-sky-950/50 text-sky-600 dark:text-sky-400 shrink-0">
              {identity?.deviceType === 'mobile' ? (
                <Smartphone className="w-5 h-5" />
              ) : (
                <Laptop className="w-5 h-5" />
              )}
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Cryptographic Light Node ({network})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 max-w-2xl">
                This device independently verifies Ed25519 validator committee signatures on every Checkpoint locally using its persistent IndexedDB keypair and attests finality to peers.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleInviteFriend}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-sky-600 text-white rounded-lg hover:bg-sky-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Invite Friends (Share PWA)</span>
            </button>
            <button
              type="button"
              disabled={!identity || syncing}
              onClick={() => identity && runSyncAndVerify(identity)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>Verify Now</span>
            </button>
          </div>
        </div>

        {shareMsg && (
          <div className="p-3 rounded-lg border border-sky-200 dark:border-sky-900 bg-sky-50 dark:bg-sky-950/30 text-xs text-sky-800 dark:text-sky-200">
            {shareMsg}
          </div>
        )}

        {syncError && (
          <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
            {syncError}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Local Peer Identity Form */}
          <form onSubmit={handleSaveLabel} className="space-y-3">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Device Name &amp; Peer ID
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={labelInput}
                onChange={(e) => setLabelInput(e.target.value)}
                placeholder="e.g. Rafiq Phone"
                className="flex-1 px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
              <button
                type="submit"
                className="px-3.5 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-800 text-white rounded-lg hover:bg-slate-800 dark:hover:bg-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Save Name
              </button>
            </div>
            {identity && (
              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 space-y-0.5">
                <div>Peer ID: {identity.peerId}</div>
                <div>Ed25519 PubKey: {truncateHex(identity.publicKeyHex, 10, 6)}</div>
              </div>
            )}
          </form>

          {/* Local Quorum Verification Result */}
          <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                Local BFT Verification
              </span>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoSync}
                  onChange={(e) => setAutoSync(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Auto-sync (6s)</span>
              </label>
            </div>

            {latestVer ? (
              <div className="space-y-1">
                <div className="text-lg font-semibold font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                  Checkpoint #{latestVer.sequenceNumber.toLocaleString()}
                </div>
                <div className="text-xs font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                  {latestVer.validSignatures}/{latestVer.totalSignatures} Validator Ed25519 Sigs Valid ·{' '}
                  {(latestVer.verifiedBps / 100).toFixed(2)}% Quorum
                </div>
              </div>
            ) : (
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Waiting for checkpoint certificate...
              </div>
            )}
          </div>

          {/* Quick Friend Transfer & Address Share */}
          <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Quick Send NEB to Friend
              </span>
              {activeWallet ? (
                <button
                  type="button"
                  onClick={handleCopyAddress}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-600 dark:text-sky-400 hover:underline cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Copy className="w-3 h-3" />
                  <span>Copy My 0x Address</span>
                </button>
              ) : (
                onOpenWalletTab && (
                  <button
                    type="button"
                    onClick={onOpenWalletTab}
                    className="text-[11px] font-medium text-sky-600 dark:text-sky-400 hover:underline cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Connect Wallet
                  </button>
                )
              )}
            </div>
            <form onSubmit={handleQuickSend} className="space-y-2">
              <input
                type="text"
                value={sendRecipient}
                onChange={(e) => setSendRecipient(e.target.value)}
                placeholder="Friend 0x... wallet address"
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  step="0.1"
                  min="0.01"
                  value={sendAmount}
                  onChange={(e) => setSendAmount(e.target.value)}
                  className="w-24 px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
                <button
                  type="submit"
                  disabled={sendBusy || !activeWallet}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium bg-sky-600 text-white rounded-lg hover:bg-sky-700 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>
                    {!activeWallet
                      ? 'Wallet Disconnected'
                      : sendBusy
                        ? 'Signing...'
                        : hasLocalSigningKey(activeWallet.address)
                          ? 'Device-Sign & Send'
                          : 'Send NEB'}
                  </span>
                </button>
              </div>
              {sendStatus && (
                <div className="text-[11px] font-mono text-slate-600 dark:text-slate-300 truncate">
                  {sendStatus}
                </div>
              )}
            </form>
          </div>
        </div>
      </section>

      {/* Multi-Device Network Grid: Friends Online + Checkpoint Proofs */}
      <section className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Connected Friends & Devices */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Connected Devices &amp; Friends ({peers.length})
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Devices posting cryptographically signed Ed25519 checkpoint attestations.
              </p>
            </div>
            <span className="text-xs font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
              {onlineCount} active now
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5">Device</th>
                  <th className="py-3 px-4">Type</th>
                  <th className="py-3 px-4 text-right">Verified CP</th>
                  <th className="py-3 px-4 text-right">Quorum</th>
                  <th className="py-3 px-5 text-right">Seen</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {peers.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-6 px-5 text-center text-slate-500 dark:text-slate-400">
                      Syncing peer attestations... Open this PWA on friends&apos; phones to see them live.
                    </td>
                  </tr>
                ) : (
                  peers.map((p) => {
                    const isSelf = identity?.peerId === p.peerId;
                    const isOnline = now - p.lastSeenAt < 30_000;
                    return (
                      <tr key={p.peerId} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-5">
                          <div className="font-medium text-slate-900 dark:text-slate-100">
                            {p.label} {isSelf ? '(This Device)' : ''}
                          </div>
                          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {p.peerId}
                          </div>
                        </td>
                        <td className="py-3 px-4 capitalize text-slate-600 dark:text-slate-300">
                          {p.deviceType}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-sky-600 dark:text-sky-400">
                          #{p.verifiedCheckpoint.toLocaleString()}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                          {(p.verifiedQuorumBps / 100).toFixed(1)}%
                        </td>
                        <td className="py-3 px-5 text-right tabular-nums">
                          <span
                            className={
                              isOnline
                                ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                                : 'text-slate-500 dark:text-slate-400'
                            }
                          >
                            {isOnline ? 'Online' : formatTimeAgo(p.lastSeenAt)}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Local Ed25519 Checkpoint Audit Log */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              On-Device Ed25519 Checkpoint Audit
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Every signature below was verified directly inside your browser/phone against the validator committee.
            </p>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {verifications.map((v) => (
              <button
                key={v.sequenceNumber}
                type="button"
                onClick={() => onInspect({ kind: 'checkpoint', id: String(v.sequenceNumber) })}
                className="w-full px-5 py-3.5 flex items-center justify-between text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 ${
                      v.verified ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-500'
                    }`}
                  />
                  <div>
                    <div className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      Checkpoint #{v.sequenceNumber.toLocaleString()}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {v.validSignatures}/{v.totalSignatures} Ed25519 committee signatures verified locally
                    </div>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-xs font-mono font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                    {(v.verifiedBps / 100).toFixed(2)}%
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {v.verified ? 'BFT Finalized' : 'Unverified'}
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
