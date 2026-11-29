import type { ObjectOwner } from '../shared/nebulaTypes';

export const MIST_PER_NEB = 1_000_000_000;

export function truncateHex(value: string, head = 8, tail = 6): string {
  if (!value) return '';
  if (value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}...${value.slice(-tail)}`;
}

export function formatNeb(mist: number, maxDecimals = 4): string {
  const neb = mist / MIST_PER_NEB;
  return neb.toLocaleString('en-US', {
    minimumFractionDigits: neb > 0 && neb < 0.01 ? 4 : 2,
    maximumFractionDigits: maxDecimals,
  });
}

export function formatMist(mist: number): string {
  return Math.round(mist).toLocaleString('en-US');
}

export function formatTimeAgo(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 5) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

export function formatOwnerShort(owner: ObjectOwner): string {
  if (owner.kind === 'AddressOwner') {
    return `Account ${truncateHex(owner.address, 6, 4)}`;
  }
  if (owner.kind === 'Shared') {
    return `Shared (v${owner.initialSharedVersion})`;
  }
  if (owner.kind === 'Immutable') {
    return 'Immutable';
  }
  return `Object ${truncateHex(owner.objectId, 6, 4)}`;
}

export function shortTypeName(fullType: string): string {
  if (fullType === 'package') return 'Move Package';
  if (fullType === '0x2::coin::Coin<0x2::neb::NEB>') return 'Coin<NEB>';
  const parts = fullType.split('::');
  if (parts.length >= 3) {
    return `${parts[1]}::${parts.slice(2).join('::')}`;
  }
  return fullType;
}
