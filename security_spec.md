# ARES-X Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. Every document under `/users/{userId}` and `/users/{userId}/aresx_state/{stateId}` is strictly owned by `request.auth.uid == userId` with `request.auth.token.email_verified == true`.
2. `/users/{userId}/aresx_state/main` cannot exist or be mutated unless the parent `/users/{userId}` document exists and its `uid` equals `request.auth.uid` (Master Gate).
3. Private keys, Agent L1 private keys, and EIP-712 Agent signatures are NEVER permitted in Firestore (enforced via strict `keys().hasOnly(...)` allowlists on both `create` and `update`, and `affectedKeys().hasOnly(...)` on `update`).
4. `uid` and `createdAt` are immutable after creation; `createdAt` must equal `request.time` on `create`, and `updatedAt` must equal `request.time` on both `create` and `update`.
5. No `list` access is granted on `/users`; `list` on `/users/{userId}/aresx_state` is strictly bound to `request.auth.uid == userId && resource.data.uid == request.auth.uid`.

## 2. The "Dirty Dozen" Adversarial Payloads (All Must Fail with PERMISSION_DENIED)
1. **Unauthenticated read/write**: `request.auth == null` reading or writing `/users/uidA/aresx_state/main`.
2. **Cross-user read**: Authenticated `uidB` reading `/users/uidA/aresx_state/main`.
3. **Cross-user write**: Authenticated `uidB` writing `/users/uidA/aresx_state/main` even with `uid: "uidB"`.
4. **UID spoofing in body**: Authenticated `uidA` creating `/users/uidA/aresx_state/main` with `uid: "uidB"`.
5. **Unverified email write**: Authenticated user with `email_verified: false` writing `/users/uidA`.
6. **Shadow field / Private key exfiltration**: `uidA` creating/updating `aresx_state/main` with extra field `agentPrivateKey: "0x..."` or `privateKey: "0x..."`.
7. **Immutable field mutation (`uid`)**: `uidA` updating `uid` on `/users/uidA/aresx_state/main`.
8. **Immutable field mutation (`createdAt`)**: `uidA` updating `createdAt` on `/users/uidA/aresx_state/main`.
9. **Client-forged timestamp**: `uidA` creating `/users/uidA/aresx_state/main` with `updatedAt` != `request.time`.
10. **ID Poisoning**: `uidA` writing `/users/uidA/aresx_state/../../../invalid` or `stateId` != `'main'` or >128 chars.
11. **Array Denial-of-Wallet**: `uidA` writing `decisionHistory` with >50 elements or `tradeHistory` with >100 elements.
12. **Blanket `users` list scraping**: Authenticated `uidA` running a collection query on `/users` to harvest other users' emails.
