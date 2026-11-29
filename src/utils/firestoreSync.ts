import type { User } from 'firebase/auth';
import {
  Timestamp,
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import type { LightPeerNode, NetworkId, WalletAccount } from '../shared/nebulaTypes';
import { OperationType, db, handleFirestoreError } from '../firebase';
import {
  BLUEPRINT_LIMITS,
  sanitizePeerLabel,
  sanitizeWalletLabel,
  validateCloudPeerPayload,
  validateCloudTxPayload,
  validateCloudWalletPayload,
} from './firestoreValidation';

export interface CloudTxRecord {
  ownerUid: string;
  digest: string;
  network: NetworkId;
  sender: string;
  kind: string;
  status: 'success' | 'failure';
  checkpoint: number;
  createdAtMs: number;
}

function toMillis(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (val && typeof val === 'object' && 'toMillis' in val && typeof (val as { toMillis: () => number }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

export async function syncUserProfile(user: User): Promise<void> {
  if (!user.emailVerified) return;
  const userPath = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);
  const displayName = (user.displayName || user.email?.split('@')[0] || 'Nebula User')
    .trim()
    .slice(0, BLUEPRINT_LIMITS.displayNameMaxLength);

  try {
    const existing = await getDoc(userRef);
    if (!existing.exists()) {
      await setDoc(userRef, {
        uid: user.uid,
        displayName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(userRef, {
        displayName,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }

  if (user.email) {
    const privatePath = `users/${user.uid}/private/info`;
    const privateRef = doc(db, 'users', user.uid, 'private', 'info');
    try {
      await setDoc(privateRef, {
        uid: user.uid,
        email: user.email.slice(0, BLUEPRINT_LIMITS.emailMaxLength),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, privatePath);
    }
  }
}

export async function upsertCloudWallet(params: {
  ownerUid: string;
  address: string;
  label: string;
  publicKeyHex: string;
  isPublic?: boolean;
}): Promise<void> {
  const address = params.address.toLowerCase();
  const publicKeyHex = params.publicKeyHex.toLowerCase();
  const label = sanitizeWalletLabel(params.label);
  const isPublic = params.isPublic ?? true;

  validateCloudWalletPayload({
    ownerUid: params.ownerUid,
    address,
    label,
    publicKeyHex,
  });

  const path = `wallets/${address}`;
  const ref = doc(db, 'wallets', address);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerUid: params.ownerUid,
        address,
        label,
        publicKeyHex,
        isPublic,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (snap.data()?.ownerUid === params.ownerUid) {
      await updateDoc(ref, {
        label,
        isPublic,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribePublicWallets(
  onUpdate: (wallets: WalletAccount[]) => void,
  onError?: (err: Error) => void
): () => void {
  const path = 'wallets';
  const q = query(collection(db, path), where('isPublic', '==', true), limit(50));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: WalletAccount[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          address: String(data.address || d.id),
          label: String(data.label || 'Cloud Wallet'),
          publicKeyHex: String(data.publicKeyHex || ''),
          keyScheme: 'Ed25519',
          custody: 'browser',
          createdAt: toMillis(data.createdAt),
        };
      });
      onUpdate(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function upsertCloudPeer(params: {
  ownerUid: string;
  peerId: string;
  label: string;
  publicKeyHex: string;
  deviceType: 'mobile' | 'desktop';
  network: NetworkId;
  verifiedCheckpoint: number;
  verifiedDigest: string;
  verifiedQuorumBps: number;
  isPublic?: boolean;
}): Promise<void> {
  const label = sanitizePeerLabel(params.label, params.peerId);
  const publicKeyHex = params.publicKeyHex.toLowerCase();
  const isPublic = params.isPublic ?? true;
  const verifiedCheckpoint = Math.max(0, Math.round(params.verifiedCheckpoint));
  const verifiedQuorumBps = Math.min(10000, Math.max(0, Math.round(params.verifiedQuorumBps)));
  const verifiedDigest = params.verifiedDigest.slice(0, 64);

  validateCloudPeerPayload({
    ownerUid: params.ownerUid,
    peerId: params.peerId,
    label,
    publicKeyHex,
    deviceType: params.deviceType,
    network: params.network,
    verifiedCheckpoint,
    verifiedDigest,
    verifiedQuorumBps,
  });

  const path = `peers/${params.peerId}`;
  const ref = doc(db, 'peers', params.peerId);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerUid: params.ownerUid,
        peerId: params.peerId,
        label,
        publicKeyHex,
        deviceType: params.deviceType,
        network: params.network,
        verifiedCheckpoint,
        verifiedDigest,
        verifiedQuorumBps,
        isPublic,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (snap.data()?.ownerUid === params.ownerUid) {
      await updateDoc(ref, {
        label,
        network: params.network,
        verifiedCheckpoint,
        verifiedDigest,
        verifiedQuorumBps,
        isPublic,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribePublicPeers(
  network: NetworkId,
  onUpdate: (peers: LightPeerNode[]) => void,
  onError?: (err: Error) => void
): () => void {
  const path = 'peers';
  const q = query(collection(db, path), where('isPublic', '==', true), limit(50));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: LightPeerNode[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          return {
            peerId: String(data.peerId || d.id),
            label: String(data.label || d.id),
            publicKeyHex: String(data.publicKeyHex || ''),
            deviceType: (data.deviceType === 'mobile' ? 'mobile' : 'desktop') as 'mobile' | 'desktop',
            network: (data.network || 'testnet') as NetworkId,
            verifiedCheckpoint: Number(data.verifiedCheckpoint || 0),
            verifiedDigest: String(data.verifiedDigest || ''),
            verifiedQuorumBps: Number(data.verifiedQuorumBps || 0),
            lastSeenAt: toMillis(data.updatedAt),
            signatureHex: '0x',
          };
        })
        .filter((p) => p.network === network)
        .sort((a, b) => b.lastSeenAt - a.lastSeenAt);
      onUpdate(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function recordCloudTransaction(params: {
  ownerUid: string;
  digest: string;
  network: NetworkId;
  sender: string;
  kind: string;
  status: 'success' | 'failure';
  checkpoint: number;
}): Promise<void> {
  const sender = params.sender.toLowerCase();
  const kind = params.kind.trim().slice(0, BLUEPRINT_LIMITS.txKindMaxLength) || 'PTB';
  const checkpoint = Math.max(0, Math.round(params.checkpoint));

  validateCloudTxPayload({
    ownerUid: params.ownerUid,
    digest: params.digest,
    sender,
    kind,
    checkpoint,
  });

  const path = `transactions/${params.digest}`;
  try {
    await setDoc(doc(db, 'transactions', params.digest), {
      ownerUid: params.ownerUid,
      digest: params.digest,
      network: params.network,
      sender,
      kind,
      status: params.status,
      checkpoint,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function subscribeUserTransactions(
  ownerUid: string,
  onUpdate: (records: CloudTxRecord[]) => void,
  onError?: (err: Error) => void
): () => void {
  const path = 'transactions';
  const q = query(collection(db, path), where('ownerUid', '==', ownerUid), limit(30));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: CloudTxRecord[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          return {
            ownerUid: String(data.ownerUid || ownerUid),
            digest: String(data.digest || d.id),
            network: (data.network || 'testnet') as NetworkId,
            sender: String(data.sender || ''),
            kind: String(data.kind || 'PTB'),
            status: (data.status === 'failure' ? 'failure' : 'success') as 'success' | 'failure',
            checkpoint: Number(data.checkpoint || 0),
            createdAtMs: toMillis(data.createdAt),
          };
        })
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      onUpdate(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}
