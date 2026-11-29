import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { ledgerDb } from './ledgerDb.ts';

interface AdminCredentialStore {
  saltHex: string;
  hashHex: string;
}

const SESSION_SECRET = process.env.ADMIN_SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');
const REVOKED_TOKENS = new Set<string>();
let claimedCredential: AdminCredentialStore | null = ledgerDb.loadAdminCredential();
let claimingLocked = false;

function hashWithScrypt(passcode: string, saltHex: string): string {
  return crypto.scryptSync(passcode, saltHex, 64).toString('hex');
}

function timingSafeMatchHex(aHex: string, bHex: string): boolean {
  const aBuf = Buffer.from(aHex, 'hex');
  const bBuf = Buffer.from(bHex, 'hex');
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

function verifyEnvPasscode(candidate: string, envSecret: string): boolean {
  const aHash = crypto.createHash('sha256').update(candidate).digest();
  const bHash = crypto.createHash('sha256').update(envSecret).digest();
  return crypto.timingSafeEqual(aHash, bHash);
}

export function getAdminAuthStatus(bearerToken?: string) {
  if (!claimedCredential) {
    claimedCredential = ledgerDb.loadAdminCredential();
  }
  const envPasscode = process.env.NEBULA_ADMIN_PASSCODE?.trim() || '';
  const configuredViaEnv = envPasscode.length > 0;
  const claimed = claimedCredential !== null;
  const authenticated = bearerToken ? isValidAdminToken(bearerToken) : false;

  return {
    configuredViaEnv,
    claimed,
    needsClaim: !configuredViaEnv && !claimed,
    authenticated,
  };
}

export function claimAdminPasscode(passcode: string): string {
  const envPasscode = process.env.NEBULA_ADMIN_PASSCODE?.trim() || '';
  if (envPasscode.length > 0) {
    throw new Error('Admin passcode is already configured via server environment variables.');
  }
  if (claimedCredential !== null || ledgerDb.loadAdminCredential() !== null || claimingLocked) {
    throw new Error('Admin passcode has already been claimed.');
  }
  const clean = passcode.trim();
  if (clean.length < 6) {
    throw new Error('Admin passcode must be at least 6 characters.');
  }

  claimingLocked = true;
  try {
    const saltHex = crypto.randomBytes(16).toString('hex');
    const hashHex = hashWithScrypt(clean, saltHex);
    claimedCredential = { saltHex, hashHex };
    ledgerDb.saveAdminCredential(claimedCredential);
    return issueAdminToken();
  } finally {
    claimingLocked = false;
  }
}

export function loginAdmin(passcode: string): string {
  const envPasscode = process.env.NEBULA_ADMIN_PASSCODE?.trim() || '';
  const clean = passcode.trim();
  if (!clean) {
    throw new Error('Passcode is required.');
  }

  if (envPasscode.length > 0) {
    if (!verifyEnvPasscode(clean, envPasscode)) {
      throw new Error('Invalid admin passcode.');
    }
    return issueAdminToken();
  }

  if (!claimedCredential) {
    claimedCredential = ledgerDb.loadAdminCredential();
  }
  if (!claimedCredential) {
    throw new Error('Admin passcode has not been claimed yet.');
  }

  const candidateHash = hashWithScrypt(clean, claimedCredential.saltHex);
  if (!timingSafeMatchHex(candidateHash, claimedCredential.hashHex)) {
    throw new Error('Invalid admin passcode.');
  }

  return issueAdminToken();
}

export function revokeAdminToken(token: string) {
  REVOKED_TOKENS.add(token);
}

function issueAdminToken(): string {
  const rawId = crypto.randomBytes(24).toString('hex');
  const exp = Date.now() + 1000 * 60 * 60 * 8; // 8-hour session
  const payload = `${rawId}.${exp}`;
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

export function extractBearerToken(req: Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return undefined;
  return authHeader.slice(7).trim();
}

export function isValidAdminToken(token: string): boolean {
  if (REVOKED_TOKENS.has(token)) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [rawId, expStr, sigHex] = parts;
  if (!/^[0-9a-f]{48}$/.test(rawId) || !/^\d+$/.test(expStr) || !/^[0-9a-f]{64}$/.test(sigHex)) {
    return false;
  }
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || Date.now() > exp) {
    return false;
  }
  const payload = `${rawId}.${expStr}`;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('hex');
  return timingSafeMatchHex(sigHex, expectedSig);
}

export function requireAdminAuth(req: Request, res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  if (!token || !isValidAdminToken(token)) {
    return res.status(401).json({ error: 'Admin authentication required.' });
  }
  next();
}
