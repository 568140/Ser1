# Security Specification — Calculator Vault E2EE Messaging

## 1. Data Invariants
1. **PII Isolation**: Email addresses live exclusively under `/users/{userId}` where only `request.auth.uid == userId` (verified) can read/write. Public-key lookup documents under `/handles/{handle}` contain zero PII and disallow `list` queries to prevent user enumeration.
2. **Private Key Confidentiality**: Wrapped private keys and PIN verifiers live under `/users/{userId}/vault/security` and are readable/writable strictly by `request.auth.uid == userId`.
3. **Zero Plaintext in Database**: Messages under `/conversations/{convId}/messages/{messageId}` store only `ciphertext` (base64 AES-GCM-256) and `iv`. Conversation documents store no message previews.
4. **Master Gate Membership**: Every read, create, and delete on `/conversations/{convId}/messages/{messageId}` verifies via `get()` on the parent `/conversations/{convId}` that `request.auth.uid in parent.data.members`.
5. **Public Key Integrity on Conversation Create**: Creating a conversation requires both `aHandle` and `bHandle` documents to exist in `/handles/{handle}` and match the supplied UIDs and SPKI public keys, preventing client-side key spoofing.
6. **Temporal Integrity**: All `createdAt` and `updatedAt` / `lastMessageAt` fields must equal `request.time`.
7. **Immutability**: `uid`, `createdAt`, `ownerId`, `members`, `isSelf`, and encrypted message payloads cannot be mutated after creation.

## 2. The Dirty Dozen Malicious Payloads
1. **Cross-user PII Read**: User B executes `get(/users/userA)` -> `PERMISSION_DENIED`.
2. **Cross-user Vault Key Read**: User B executes `get(/users/userA/vault/security)` -> `PERMISSION_DENIED`.
3. **Handle Scraping**: User A executes `list(/handles)` -> `PERMISSION_DENIED`.
4. **Handle Hijack**: User B writes `/handles/alice_01` where `existing().uid == 'userA'` -> `PERMISSION_DENIED`.
5. **Shadow Field Injection**: User A writes `/users/userA` with extra field `{ isAdmin: true }` -> `PERMISSION_DENIED`.
6. **Identity Spoofing on Message**: User A creates `/conversations/conv1/messages/m1` with `senderId: 'userB'` -> `PERMISSION_DENIED`.
7. **MITM Key Substitution**: User A creates `/conversations/a_b` with modified `bPublicKey` not matching `/handles/b_handle` -> `PERMISSION_DENIED`.
8. **Eavesdropping Non-Member**: User C lists `/conversations/a_b/messages` -> `PERMISSION_DENIED`.
9. **Oversized Ciphertext DoS**: User A sends `ciphertext` of length 20,000 chars (> 16,000) -> `PERMISSION_DENIED`.
10. **Forged Timestamp**: User A creates message with client timestamp `2020-01-01T00:00:00Z` -> `PERMISSION_DENIED`.
11. **Unverified Email Write**: User with `email_verified: false` attempts to write `/handles/test_user` -> `PERMISSION_DENIED`.
12. **Message Tampering**: User A attempts to `update` an existing message's `ciphertext` -> `PERMISSION_DENIED`.
