import * as ed from '@noble/ed25519';
import type {
  Checkpoint,
  NetworkId,
  PtbCommand,
  ValidatorInfo,
  WalletAccount,
} from '../shared/nebulaTypes';

interface BrowserKeyRecord {
  address: string;
  label: string;
  publicKeyHex: string;
  secretKeyHex: string;
}

export interface PeerIdentity {
  peerId: string;
  label: string;
  publicKeyHex: string;
  secretKeyHex: string;
  deviceType: 'mobile' | 'desktop';
}

export interface CheckpointVerificationResult {
  sequenceNumber: number;
  verified: boolean;
  verifiedBps: number;
  validSignatures: number;
  totalSignatures: number;
  error?: string;
}

const DB_NAME = 'nebula_keystore_v1';
const WALLET_STORE = 'wallets';
const PEER_STORE = 'peer_identity';
const ACTIVE_WALLET_STORAGE_KEY = 'nebula_active_wallet_address';
const browserKeys = new Map<string, BrowserKeyRecord>();

export function getStoredActiveAddress(): string {
  try {
    return localStorage.getItem(ACTIVE_WALLET_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function setStoredActiveAddress(address: string | null): void {
  try {
    if (!address) {
      localStorage.removeItem(ACTIVE_WALLET_STORAGE_KEY);
    } else {
      localStorage.setItem(ACTIVE_WALLET_STORAGE_KEY, address.toLowerCase());
    }
  } catch {
    // Ignore storage unavailable in restricted contexts
  }
}

function toHex(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function fromHex(hex: string): Uint8Array {
  const clean = hex.replace(/^0x/, '').toLowerCase();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function openKeystoreDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(WALLET_STORE)) {
        db.createObjectStore(WALLET_STORE, { keyPath: 'address' });
      }
      if (!db.objectStoreNames.contains(PEER_STORE)) {
        db.createObjectStore(PEER_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(storeName: string, value: unknown): Promise<void> {
  try {
    const db = await openKeystoreDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(value);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage quota / private mode failures
  }
}

async function idbDelete(storeName: string, key: string): Promise<void> {
  try {
    const db = await openKeystoreDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore delete failures
  }
}

async function idbGetAll<T>(storeName: string): Promise<T[]> {
  try {
    const db = await openKeystoreDb();
    return await new Promise<T[]>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve((req.result as T[]) || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

function toWalletAccount(rec: BrowserKeyRecord, serverMatch?: WalletAccount): WalletAccount {
  return {
    address: rec.address,
    label: rec.label || serverMatch?.label || `Device Wallet`,
    publicKeyHex: rec.publicKeyHex,
    keyScheme: 'Ed25519',
    custody: 'browser',
    createdAt: serverMatch?.createdAt || Date.now(),
  };
}

export async function initBrowserKeystore(existingServerWallets: WalletAccount[] = []): Promise<WalletAccount[]> {
  const saved = await idbGetAll<BrowserKeyRecord>(WALLET_STORE);
  const serverByAddr = new Map(existingServerWallets.map((w) => [w.address.toLowerCase(), w]));
  const localAccounts: WalletAccount[] = [];

  browserKeys.clear();
  for (const rec of saved) {
    const addrLower = rec.address.toLowerCase();
    browserKeys.set(addrLower, rec);
    localAccounts.push(toWalletAccount(rec, serverByAddr.get(addrLower)));
    if (existingServerWallets.length > 0 && !serverByAddr.has(addrLower)) {
      await fetch('/api/wallets/register-browser', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label: rec.label,
          publicKeyHex: rec.publicKeyHex,
        }),
      }).catch(() => undefined);
    }
  }
  return localAccounts;
}

export async function getLocalWallets(serverWallets: WalletAccount[] = []): Promise<WalletAccount[]> {
  const saved = await idbGetAll<BrowserKeyRecord>(WALLET_STORE);
  const serverByAddr = new Map(serverWallets.map((w) => [w.address.toLowerCase(), w]));
  browserKeys.clear();
  return saved.map((rec) => {
    browserKeys.set(rec.address.toLowerCase(), rec);
    return toWalletAccount(rec, serverByAddr.get(rec.address.toLowerCase()));
  });
}

async function deriveNebulaAddress(publicKey: Uint8Array): Promise<string> {
  const addrInput = new Uint8Array(1 + publicKey.length);
  addrInput[0] = 0x00;
  addrInput.set(publicKey, 1);
  const addrDigest = await crypto.subtle.digest('SHA-256', addrInput);
  return '0x' + toHex(addrDigest);
}

export async function generateBrowserEd25519Wallet(label = 'Device Wallet'): Promise<{
  publicKeyHex: string;
  address: string;
}> {
  const { secretKey, publicKey } = await ed.keygenAsync();
  const publicKeyHex = '0x' + toHex(publicKey);
  const secretKeyHex = toHex(secretKey);
  const address = (await deriveNebulaAddress(publicKey)).toLowerCase();

  const record: BrowserKeyRecord = {
    address,
    label: label.trim() || `Device Wallet`,
    publicKeyHex,
    secretKeyHex,
  };
  browserKeys.set(record.address, record);
  await idbPut(WALLET_STORE, record);

  return { publicKeyHex, address };
}

export async function importBrowserEd25519Wallet(
  rawSecretHex: string,
  label = 'Imported Wallet'
): Promise<{ publicKeyHex: string; address: string }> {
  let cleanHex = rawSecretHex.trim().replace(/^0x/i, '').toLowerCase();
  if (cleanHex.length === 128 && /^[0-9a-f]{128}$/.test(cleanHex)) {
    // Support 64-byte expanded Ed25519 key by extracting 32-byte seed
    cleanHex = cleanHex.slice(0, 64);
  }
  if (!/^[0-9a-f]{64}$/.test(cleanHex)) {
    throw new Error('Private key must be a 64-character Ed25519 hex key (32 bytes).');
  }
  const secretBytes = fromHex(cleanHex);
  const publicKey = await ed.getPublicKeyAsync(secretBytes);
  const publicKeyHex = '0x' + toHex(publicKey);
  const address = (await deriveNebulaAddress(publicKey)).toLowerCase();

  const record: BrowserKeyRecord = {
    address,
    label: label.trim() || `Imported ${address.slice(0, 8)}`,
    publicKeyHex,
    secretKeyHex: cleanHex,
  };
  browserKeys.set(record.address, record);
  await idbPut(WALLET_STORE, record);

  return { publicKeyHex, address };
}

export function exportBrowserSecretKeyHex(address: string): string | null {
  const entry = browserKeys.get(address.toLowerCase());
  return entry ? '0x' + entry.secretKeyHex : null;
}

export async function removeLocalWallet(address: string): Promise<void> {
  const addrLower = address.toLowerCase();
  browserKeys.delete(addrLower);
  await idbDelete(WALLET_STORE, addrLower);
  if (getStoredActiveAddress().toLowerCase() === addrLower) {
    setStoredActiveAddress(null);
  }
}

export function hasLocalSigningKey(address: string): boolean {
  return browserKeys.has(address.toLowerCase());
}

export async function executeSignedPtb(params: {
  network: NetworkId;
  sender: string;
  commands: PtbCommand[];
  gasBudget?: number;
}) {
  const entry = browserKeys.get(params.sender.toLowerCase());
  let body: Record<string, unknown> = {
    sender: params.sender,
    commands: params.commands,
    gasBudget: params.gasBudget,
  };

  if (entry) {
    const enc = new TextEncoder();
    const cmdDigest = await crypto.subtle.digest(
      'SHA-256',
      enc.encode(JSON.stringify(params.commands))
    );
    const cmdHashHex = toHex(cmdDigest);
    const signedPayload = `${params.network}:${params.sender}:${Date.now()}:${cmdHashHex}`;
    const sigBytes = await ed.signAsync(enc.encode(signedPayload), fromHex(entry.secretKeyHex));
    body = {
      ...body,
      clientSignatureHex: '0x' + toHex(sigBytes),
      publicKeyHex: entry.publicKeyHex,
      signedPayload,
    };
  }

  const res = await fetch(`/api/${params.network}/ptb`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  return { ok: res.ok, data };
}

function detectDeviceType(): 'mobile' | 'desktop' {
  if (typeof navigator === 'undefined') return 'desktop';
  return /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent) ? 'mobile' : 'desktop';
}

export async function getOrCreatePeerIdentity(customLabel?: string): Promise<PeerIdentity> {
  const rows = await idbGetAll<{ id: string } & PeerIdentity>(PEER_STORE);
  const existing = rows[0];
  if (existing) {
    if (customLabel && customLabel.trim() && customLabel.trim() !== existing.label) {
      const updated = { ...existing, label: customLabel.trim().slice(0, 32) };
      await idbPut(PEER_STORE, updated);
      return updated;
    }
    return existing;
  }

  const { secretKey, publicKey } = await ed.keygenAsync();
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(publicKey));
  const peerId = 'peer_' + toHex(digest).slice(0, 16);
  const deviceType = detectDeviceType();
  const identity: PeerIdentity = {
    peerId,
    label:
      customLabel?.trim().slice(0, 32) ||
      `${deviceType === 'mobile' ? 'Phone' : 'Desktop'} ${peerId.slice(5, 9)}`,
    publicKeyHex: '0x' + toHex(publicKey),
    secretKeyHex: toHex(secretKey),
    deviceType,
  };
  await idbPut(PEER_STORE, { id: 'primary', ...identity });
  return identity;
}

export async function updatePeerLabel(label: string): Promise<PeerIdentity> {
  return getOrCreatePeerIdentity(label);
}

export async function verifyCheckpointCertificate(
  network: NetworkId,
  checkpoint: Checkpoint,
  validators: ValidatorInfo[],
  quorumThresholdBps = 6667
): Promise<CheckpointVerificationResult> {
  const sigs = checkpoint.committeeSignatures || [];
  if (sigs.length === 0) {
    return {
      sequenceNumber: checkpoint.sequenceNumber,
      verified: false,
      verifiedBps: 0,
      validSignatures: 0,
      totalSignatures: 0,
      error: 'No validator quorum signatures attached to checkpoint.',
    };
  }

  const validatorMap = new Map(validators.map((v) => [v.address.toLowerCase(), v]));
  const msgBytes = new TextEncoder().encode(
    `nebula-cp:${network}:${checkpoint.sequenceNumber}:${checkpoint.epoch}:${checkpoint.digest}`
  );

  let verifiedBps = 0;
  let validSignatures = 0;
  const seenValidators = new Set<string>();

  for (const sig of sigs) {
    const addrLower = sig.validatorAddress.toLowerCase();
    if (seenValidators.has(addrLower)) continue;
    const committeeMember = validatorMap.get(addrLower);
    if (!committeeMember || committeeMember.status !== 'Active') continue;
    if (
      committeeMember.publicKeyHex &&
      committeeMember.publicKeyHex.toLowerCase() !== sig.publicKeyHex.toLowerCase()
    ) {
      continue;
    }

    try {
      const ok = await ed.verifyAsync(
        fromHex(sig.signatureHex),
        msgBytes,
        fromHex(sig.publicKeyHex)
      );
      if (ok) {
        seenValidators.add(addrLower);
        validSignatures += 1;
        verifiedBps += committeeMember.votingPower;
      }
    } catch {
      // Skip malformed signature
    }
  }

  return {
    sequenceNumber: checkpoint.sequenceNumber,
    verified: verifiedBps >= quorumThresholdBps,
    verifiedBps,
    validSignatures,
    totalSignatures: sigs.length,
  };
}

export async function signPeerHeartbeat(params: {
  network: NetworkId;
  identity: PeerIdentity;
  verifiedCheckpoint: number;
  verifiedDigest: string;
  verifiedQuorumBps: number;
}): Promise<{ timestamp: number; signatureHex: string }> {
  const timestamp = Date.now();
  const canonicalMsg = `nebula-peer:${params.network}:${params.identity.peerId}:${params.verifiedCheckpoint}:${params.verifiedDigest}:${params.verifiedQuorumBps}:${timestamp}`;
  const sigBytes = await ed.signAsync(
    new TextEncoder().encode(canonicalMsg),
    fromHex(params.identity.secretKeyHex)
  );
  return {
    timestamp,
    signatureHex: '0x' + toHex(sigBytes),
  };
}
