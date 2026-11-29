import type { NetworkId } from '../shared/nebulaTypes';

// Synchronized verbatim with firebase-blueprint.json constraints
export const BLUEPRINT_LIMITS = {
  idPattern: /^[a-zA-Z0-9_\-]+$/,
  idMaxLength: 128,
  addressPattern: /^0x[0-9a-f]{64}$/,
  addressLength: 66,
  peerIdPattern: /^peer_[0-9a-f]{16}$/,
  peerIdMinLength: 10,
  peerIdMaxLength: 32,
  displayNameMaxLength: 64,
  emailMaxLength: 160,
  walletLabelMaxLength: 48,
  peerLabelMaxLength: 32,
  digestMinLength: 16,
  digestMaxLength: 64,
  txKindMaxLength: 32,
} as const;

export function sanitizeWalletLabel(raw: string, fallback = 'Device Wallet'): string {
  const clean = raw.trim().slice(0, BLUEPRINT_LIMITS.walletLabelMaxLength);
  return clean.length >= 1 ? clean : fallback.slice(0, BLUEPRINT_LIMITS.walletLabelMaxLength);
}

export function sanitizePeerLabel(raw: string, fallback = 'Light Peer'): string {
  const clean = raw.trim().slice(0, BLUEPRINT_LIMITS.peerLabelMaxLength);
  return clean.length >= 1 ? clean : fallback.slice(0, BLUEPRINT_LIMITS.peerLabelMaxLength);
}

export function validateCloudWalletPayload(input: {
  ownerUid: string;
  address: string;
  label: string;
  publicKeyHex: string;
}): void {
  if (!BLUEPRINT_LIMITS.idPattern.test(input.ownerUid) || input.ownerUid.length > BLUEPRINT_LIMITS.idMaxLength) {
    throw new Error('Invalid ownerUid format for Firestore RegisteredWallet.');
  }
  if (!BLUEPRINT_LIMITS.addressPattern.test(input.address.toLowerCase())) {
    throw new Error('Invalid wallet address format (expected 0x + 64 lowercase hex).');
  }
  if (!BLUEPRINT_LIMITS.addressPattern.test(input.publicKeyHex.toLowerCase())) {
    throw new Error('Invalid Ed25519 publicKeyHex format.');
  }
  if (input.label.trim().length < 1 || input.label.trim().length > BLUEPRINT_LIMITS.walletLabelMaxLength) {
    throw new Error(`Wallet label must be 1-${BLUEPRINT_LIMITS.walletLabelMaxLength} characters.`);
  }
}

export function validateCloudPeerPayload(input: {
  ownerUid: string;
  peerId: string;
  label: string;
  publicKeyHex: string;
  deviceType: 'mobile' | 'desktop';
  network: NetworkId;
  verifiedCheckpoint: number;
  verifiedDigest: string;
  verifiedQuorumBps: number;
}): void {
  if (!BLUEPRINT_LIMITS.idPattern.test(input.ownerUid)) {
    throw new Error('Invalid ownerUid for LightPeerAttestation.');
  }
  if (!BLUEPRINT_LIMITS.peerIdPattern.test(input.peerId)) {
    throw new Error('Invalid peerId format.');
  }
  if (!BLUEPRINT_LIMITS.addressPattern.test(input.publicKeyHex.toLowerCase())) {
    throw new Error('Invalid peer Ed25519 public key.');
  }
  if (input.label.trim().length < 1 || input.label.trim().length > BLUEPRINT_LIMITS.peerLabelMaxLength) {
    throw new Error(`Peer label must be 1-${BLUEPRINT_LIMITS.peerLabelMaxLength} characters.`);
  }
  if (!Number.isInteger(input.verifiedCheckpoint) || input.verifiedCheckpoint < 0) {
    throw new Error('verifiedCheckpoint must be a non-negative integer.');
  }
  if (
    !Number.isInteger(input.verifiedQuorumBps) ||
    input.verifiedQuorumBps < 0 ||
    input.verifiedQuorumBps > 10000
  ) {
    throw new Error('verifiedQuorumBps must be between 0 and 10000.');
  }
  if (input.verifiedDigest.length < 8 || input.verifiedDigest.length > 64) {
    throw new Error('verifiedDigest length out of bounds.');
  }
}

export function validateCloudTxPayload(input: {
  ownerUid: string;
  digest: string;
  sender: string;
  kind: string;
  checkpoint: number;
}): void {
  if (!BLUEPRINT_LIMITS.idPattern.test(input.ownerUid)) {
    throw new Error('Invalid ownerUid for TxActivityRecord.');
  }
  if (
    !BLUEPRINT_LIMITS.idPattern.test(input.digest) ||
    input.digest.length < BLUEPRINT_LIMITS.digestMinLength ||
    input.digest.length > BLUEPRINT_LIMITS.digestMaxLength
  ) {
    throw new Error('Invalid transaction digest format.');
  }
  if (!BLUEPRINT_LIMITS.addressPattern.test(input.sender.toLowerCase())) {
    throw new Error('Invalid sender address.');
  }
  if (input.kind.trim().length < 1 || input.kind.trim().length > BLUEPRINT_LIMITS.txKindMaxLength) {
    throw new Error('Invalid transaction kind.');
  }
  if (!Number.isInteger(input.checkpoint) || input.checkpoint < 0) {
    throw new Error('Invalid checkpoint number.');
  }
}
