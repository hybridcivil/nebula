# Nebula Network — Firestore Security Specification

## 1. Data Invariants
1. **Strict Identity Ownership**: Every user profile (`/users/{userId}`), private PII (`/users/{userId}/private/{docId}`), wallet registry (`/wallets/{walletId}`), peer attestation (`/peers/{peerId}`), and transaction receipt (`/transactions/{txId}`) MUST match `request.auth.uid` on creation and preserve ownership immutability on updates.
2. **Email Verification Gate**: All authenticated reads and writes require `request.auth != null && request.auth.token.email_verified == true`.
3. **PII Isolation**: User emails live exclusively under `/users/{userId}/private/info` and are readable only by the owning user or an admin.
4. **Non-Custodial Key Boundary**: `/wallets/{walletId}` stores only public keys (`0x` + 64 hex) and labels—never secret keys. Document ID `walletId` must match `address` and be immutable.
5. **Immutable Transaction Receipts & Temporal Integrity**: `/transactions/{txId}` records are append-only (`allow update: if false;`), and all `createdAt` / `updatedAt` timestamps must equal `request.time`.
6. **Zero Blanket List Queries**: Every `allow list` rule evaluates `resource.data` directly against `request.auth.uid` or `resource.data.isPublic == true` without `get()`/`exists()` lookups.

## 2. The "Dirty Dozen" Malicious Payloads (All Must Return `PERMISSION_DENIED`)
1. **Unauthenticated Write**: Create `/wallets/0x...` with `request.auth == null`.
2. **Unverified Email Spoof**: Admin email `engrkalilinux@gmail.com` with `email_verified: false` attempting admin write or wallet read.
3. **Shadow Field Injection (Create)**: Create `/wallets/{id}` with extra ghost field `isAdmin: true`.
4. **Shadow Field Injection (Update)**: Update `/wallets/{id}` changing `label` plus extra ghost field `verified: true`.
5. **Identity Spoofing**: Create `/wallets/{id}` setting `ownerUid` to another user's UID.
6. **Owner Hijack (Update)**: Update `/wallets/{id}` changing `ownerUid` or `publicKeyHex`.
7. **PII Cross-User Read**: Authenticated User B reading `/users/userA/private/info`.
8. **Self-Assigned Admin**: Non-admin user creating `/admins/{myUid}`.
9. **Path ID Poisoning**: Create `/wallets/{1500-char-junk-id}` or `/users/bad$id`.
10. **Client Timestamp Tampering**: Create `/transactions/{txId}` with backdated `createdAt` instead of `request.time`.
11. **Immutable Receipt Mutation**: Update `/transactions/{txId}` changing `status` from `'failure'` to `'success'`.
12. **Blanket Collection Scrape**: `list` query on `/transactions` without filtering by `ownerUid == request.auth.uid`, or `list` query on `/users` by a non-admin.
