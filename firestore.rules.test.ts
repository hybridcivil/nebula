/**
 * Nebula Network — Phase 0 Security Specification Verification Harness
 * Validates blueprint schema bounds and Dirty Dozen security invariants against firestore.rules.
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const blueprint = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'firebase-blueprint.json'), 'utf8'));
const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');

// 1. Verify global default deny is present
assert.ok(
  rulesText.includes('match /{document=**}') && rulesText.includes('allow read, write: if false;'),
  'Global default-deny rule must be present'
);

// 2. Verify every collection path in firebase-blueprint.json has a matching block in firestore.rules
for (const collectionPath of Object.keys(blueprint.firestore)) {
  const leaf = collectionPath.split('/').slice(-2)[0];
  assert.ok(
    rulesText.includes(`match /${leaf}/`) || rulesText.includes(`match ${collectionPath}`),
    `Missing match block for blueprint path ${collectionPath}`
  );
}

// 3. Verify Dirty Dozen structural protections exist
assert.ok(rulesText.includes('request.auth.token.email_verified == true'), 'Email verification gate required');
assert.ok(rulesText.includes('isValidId('), 'Path ID poisoning guard required');
assert.ok(rulesText.includes('affectedKeys().hasOnly('), 'Update field allowlist required');
assert.ok(rulesText.includes('request.time'), 'Server timestamp enforcement required');
assert.ok(rulesText.includes('exists(/databases/$(database)/documents/users/$(userId))'), 'Parent existence Master Gate required');
assert.ok(rulesText.includes('allow update: if false;'), 'Immutable transaction receipts must forbid updates');

console.log('All Nebula Firestore security invariant checks passed.');
