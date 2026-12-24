# Spike: Spaces public beta for the reader's Library

Orbit: ATO-209. Researched 2026-12-24. Atproto code was read on `main` at [`ffb1c16`](https://github.com/bluesky-social/atproto/tree/ffb1c16a9db8ce50130efab334747d501015afb2) (2026-12-23); the Spaces code came with [`209184e`](https://github.com/bluesky-social/atproto/commit/209184efa72fe60e6374bed5a8e9ad07bf9e0838) ("Atproto spaces", #6031). The atproto.com pages were read at [`1715cd5`](https://github.com/bluesky-social/atproto-website/tree/1715cd5793730366ef9e5fd8cd64ba3f679a0ef4) of the website repo. Versions come from `npm view` on 2026-12-24, and the published packages were read in a scratch folder outside the repo. No repo test calls a PDS, and nothing in the repo changed for this spike except this file and ADR 0024.

Each answer says how it is known:

- **[spec]**: read in a lexicon, the spec or an atproto.com page.
- **[code]**: read in the atproto code at `ffb1c16`, or in the published package.
- **[not run]**: a call on a local PDS (`@atproto/dev-env` 0.10.3) was planned, but the agent sandbox blocked the run. No answer here comes from a run. Section "To check with the test account" lists what must be seen live.

The code is the reference PDS. bsky.social runs a build of it, but its settings (rate limits, notification sending) are not public. Answers 4, 5 and 7 say what the code does, not what bsky.social does.

## TL;DR

The design of ADR 0024 holds, with 4 changes. The ADR moves to accepted with an amendment.

- **Packages**: the package change installs `@atproto/lexicon` **0.7.25**, `@atproto/oauth-client-node` **0.6.1**, `@atproto/syntax` 0.8.0 and `@atproto-labs/fetch-node` 0.6.1. `@atproto/api` (0.34.2 has every `com.atproto.space.*` call [code]) and `oauth-client-node` 0.7.0 (latest) come with the `SpaceHost` adapter, if it needs them.
- **Scope**: name the collections in the scope, then **no lexicon must be published** and the scope does not change at each refresh [code]. `manage` is a separate parameter, not an action (the ticket lists it as an action) [code]. The scope must also be in the client metadata [code]. The PDS writes the granted scope again (`authority=self` becomes the reader's DID, collections sorted), so the server parses the granted scope and never compares strings [code].
- **Capability**: probe `GET {pds}/xrpc/com.atproto.space.listSpaces?limit=0` with no auth. 400 "Invalid com.atproto.space.listSpaces params" means yes; 401, 501 or 400 "No service configured" means no; any other answer is unknown, and unknown does not show the Space line [code, not run].
- **Copy time**: 2,000 records cost 6,000 points; the hourly limit is 5,000 points per Account [code]. The copy takes **more than 1 hour**, and must also cut batches at 1 MB (a Label with many Works is large).
- **Sync trigger**: `authorizeSpaceSync` with `notify` registers the server. Updates are best effort, with **no signature** (a token in the body only), and the registration ends with the credential (**10 min** by default). After that, the first update sends `registrationExpired`, which the PDS retries for 72 h [code]. So a notification is a hint only: the server always reads `listRepoOps` with its own OAuth session. Keep a nightly read, by a job inside the server, as the safety net.
- **Op log**: the reference PDS never prunes `listRepoOps` by time; it clears the log only on account migration (`importRepo`) and `clearRecords` [code]. But `listRepoOps` does not check that `since` is still in the log, so the server finds a cut log only by the set hash: after the last page it compares `commit.data` with the hash of its own (collection, rkey, CID) set, and reads the whole Space on a mismatch [spec, code]. An op has **no author field**: the server takes the newest op of each record and compares it with the **agreed state** of that record (the last CID, or "deleted", that the instance and the Space agreed on); same means nothing to do, anything else is applied.
- **Record types**: decided on 2026-12-24: the Space holds 8 types, the 6 of the first ADR 0024 draft plus `goal` and `note` (Private), because a collection added to the scope later needs a new sign-in for each reader. `profile` stays public and is not in the Space. The rate budget holds (section 7).
- **Owner decisions (2026-12-24)**: while the Space is on, the server keeps the AT Protocol session when the reader closes the last browser session, or the background sync stops; when the Space is off, it ends as today. The delete of an Account with no activity for 2 years keeps the reader's Space, which only the reader deletes (ADR 0024, "Session" and "Delete and export").

## 1. The personal Space calls, the scope and the consent screen

**Answer: every call exists in `@atproto/api` 0.34.2 as `agent.com.atproto.space.<method>`. Use the scope with named collections and `skey=self`; no lexicon must be published. A second sign-in can add the scope, but it replaces the scope of the session before.**

Calls (lexicons in [`lexicons/com/atproto/space/`](https://github.com/bluesky-social/atproto/tree/ffb1c16a9db8ce50130efab334747d501015afb2/lexicons/com/atproto/space)) [spec]:

| Call | Input | Output | Errors |
|---|---|---|---|
| `createSpace` (procedure) | `{ spaceType: "app.atomes.library", skey?: "self", policy: { $type: "com.atproto.personalspace.policy" } }` (no `skey`: the PDS makes a TID) | `{ space }`, a space ref `at:space/{did}/app.atomes.library/self` | `SpaceAlreadyExists`, `UnsupportedPolicy` |
| `putRecord` (procedure) | `{ space, repo: did, collection, rkey, validate?, record }` | `{ uri, cid, validationStatus?: "valid" \| "unknown" }` | `SpaceNotFound` |
| `getRecord` (query) | `{ space, repo, collection, rkey }` | `{ uri, cid, value }` | `RecordNotFound`, `SpaceNotFound` |
| `listRecords` (query) | `{ space, repo, collection, limit?, cursor? }` | `{ records: [{ uri, cid, value }], cursor? }` | `SpaceNotFound` |
| `applyWrites` (procedure) | `{ space, repo, validate?, writes: [#create { collection, rkey?, value } \| #update { collection, rkey, value } \| #delete { collection, rkey }] }` | `{ results: [#createResult { uri, cid, validationStatus } \| #updateResult \| #deleteResult {}] }`. **No rev**, no swap field | `SpaceNotFound`, `RecordNotFound` (update of a missing record), `RecordAlreadyExists` (create of an existing one) |
| `getLatestCommit` (query) | `{ space, repo }` | `{ commit: { ver, repo, space, rev, data } }` | as `listRepoOps` |
| `deleteSpace` (procedure) | `{ space }` | `{}` | `SpaceNotFound`, `NotAuthorized` |

Notes:

- The space ref format changed in the beta: `at:space/{spaceDid}/{spaceType}/{skey}` ([`@atproto/lexicon` 0.7.23 CHANGELOG](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/lexicon/CHANGELOG.md)). The alpha form `at://…/space/…` of spike 0001 is gone [code].
- `createSpace` on a deleted space with the same `skey` makes it live again, empty ([`transactor.ts` L45–50](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/pds/src/actor-store/space/transactor.ts#L45-L50)) [code]. So `skey=self` works again after "Also delete my Space data".
- The PDS does not know the `app.atomes.*` lexicons, so a write returns `validationStatus: "unknown"`. The server checks records itself, as today [code].

**Scope** ([`space-permission.ts`](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/oauth/oauth-scopes/src/scopes/space-permission.ts)) [code]:

- Parameters: `authority` (`self` by default, or `*`, or a DID), `skey` (`*` by default), `collection` (repeatable; none means no write), `action` (repeatable), `manage` (repeatable).
- `action` takes `read_self`, `read`, `create`, `update`, `delete`. The default is `read`, `create`, `update`, `delete`. `read` includes `read_self`.
- `manage` takes `create`, `update`, `delete`, with **no default**. `createSpace` needs `manage=create`; `deleteSpace` needs `manage=delete` and the caller must be the space authority. The ticket lists "manage" as an action: it is not.
- Reads of the reader's own repo in the space (`getRecord`, `listRecords`, `listRepoOps`, `getLatestCommit`, `getRepo`) need `read_self` ([`util.ts` L135–156](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/pds/src/api/com/atproto/space/util.ts#L135-L156)). `getDelegationToken` needs `read`.

The scope for atomes, with the 8 types of ADR 0024:

```
space:app.atomes.library?skey=self&collection=app.atomes.copy&collection=app.atomes.readingStatus&collection=app.atomes.follow&collection=app.atomes.toBuy&collection=app.atomes.label&collection=app.atomes.loan&collection=app.atomes.goal&collection=app.atomes.note&manage=create&manage=delete
```

The sign-in sends it after the scopes the server already uses (`atproto`, and the `repo?…` scope while the Account publishes).

**Must the space-type lexicon be published?** No, if the scope names its collections [code]:

- A bare `space:app.atomes.library` (no `collection`) asks the PDS to fetch the published space-type lexicon to learn its collections. If it does not resolve, the authorize request fails with `invalid_scope` "Unable to retrieve space declarations" ([`oauth-provider.ts` L989](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/oauth/oauth-provider/src/oauth-provider.ts#L989)). This is what spike 0001 saw on the alpha.
- With named collections, the lookup is for display only: without a lexicon, the consent screen shows the NSID in place of the lexicon `title`.
- The token scope is built again at the code exchange and at **each refresh** ([`token-manager.ts` L133, L261](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/oauth/oauth-provider/src/token/token-manager.ts#L261)). A bare scope gets its collections again from the lexicon at each refresh, so a lexicon change changes live sessions. A scope with named collections does not change.
- Cost: a collection added later needs a new sign-in for each reader, as for the `repo` scope (spike 0003, risk 4).

**Client metadata**: the PDS refuses a scope that the client metadata does not declare: "Scope … is not declared in the client metadata" ([`client.ts` L378–391](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/oauth/oauth-provider/src/client/client.ts#L378-L391)) [code]. So `confidentialClientMetadata` (`src/lib/auth/client-config.ts`) must list the space scope, even while no sign-in asks for it.

**Granted scope**: the token scope is not the string that atomes sent [code]. At token issue the provider calls `withResolvedAuthority(userDid)` ([`lexicon-manager.ts` L178](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/oauth/oauth-provider/src/lexicon/lexicon-manager.ts#L178)), so `authority=self` becomes `authority=did:plc:…`, and the parser normalizes the parameters ([`space-permission.ts` L207–258](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/oauth/oauth-scopes/src/scopes/space-permission.ts#L207-L258)): collections are deduplicated and sorted (`*` replaces the list), actions and `manage` come in a fixed order, and default values can be left out. So the server parses each `space:` scope of the granted scope (as `grantsCollections` in `client-config.ts` does for the `repo` scope) and checks: space type `app.atomes.library`, authority the reader's DID (or `self`), `skey` `self` or `*`, every needed collection (or `*`), actions `read`, `create`, `update`, `delete`, and `manage` `create` and `delete`. It never compares the scope string.

**Second sign-in**: a session that exists cannot get a scope added. A new authorize request gives a new session with the scope it asks for, and it replaces the one before (ADR 0013, amendment 2026-12-22) [code]. So the Space sign-in asks `atproto`, the `repo?…` scope if the Account publishes, and the space scope. Each later sign-in of that Account asks for the space scope again while the Space is on.

**Consent screen** ([`scope-description.tsx`](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/oauth/oauth-provider-ui/src/components/utils/scope-description.tsx)) [code]: a card "Spaces" with the text "Spaces (such as group chats, forums, or shared albums) hold data that's only visible to their members. The application requests the following access:", a warning "Spaces can hold personal data", a line "app.atomes.library spaces you own" (the lexicon `title` if published), badges Read / Read own data / Write / Manage, and details such as "**Create** spaces." The text is in English only on the reference PDS; other hosts can change it.

## 2. Capability: does the PDS support Spaces?

**Answer: no field says so. Probe `GET {pds}/xrpc/com.atproto.space.listSpaces?limit=0` with no auth. A PDS with Spaces checks the parameters before the authentication and answers 400 `InvalidRequest` "Invalid com.atproto.space.listSpaces params: …". A PDS without Spaces answers 401, 501, or 400 "No service configured for com.atproto.space.listSpaces". Any other answer is unknown, and unknown counts as no. [code, not run]**

- `com.atproto.server.describeServer` has no Spaces field. The OAuth metadata `scopes_supported` lists only `atproto` and the transition scopes [code].
- An unauthenticated call with valid parameters cannot tell: a PDS without Spaces sends each method it does not know to its AppView (`proxyHandler`, the `catchall` of the XRPC server), and that path checks the authentication before it proxies ([`pipethrough.ts` L102–155](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/pds/src/pipethrough.ts#L102-L155)). So both kinds of PDS give 401 `AuthMissing`. (Spike 0008 first used that 401 as the yes; it was a false yes.)
- A PDS with Spaces registers `listSpaces` with `server.add` ([`listSpaces.ts` L8](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/pds/src/api/com/atproto/space/listSpaces.ts#L8)). Its handler checks the parameters, then the authentication ([`server.ts` L476–481](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/xrpc-server/src/server.ts#L476-L481)). The lexicon sets `limit` minimum 1 ([`listSpaces.json`](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/lexicons/com/atproto/space/listSpaces.json)), so `limit=0` fails first, with the message `Invalid com.atproto.space.listSpaces params: …` ([`util.ts` L224–238](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/xrpc-server/src/util.ts#L224-L238)).
- A PDS without Spaces never checks the parameters of a method it does not know. The catchall picks the proxy target first: with an AppView it then asks for authentication (401 `AuthMissing`); with no AppView it throws `No service configured for com.atproto.space.listSpaces` (400) ([`pipethrough.ts` L374–384](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/pds/src/pipethrough.ts#L374-L384)). An XRPC server with no catchall answers 501 `MethodNotImplemented` ([`server.ts` L417–420](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/xrpc-server/src/server.ts#L417-L420)).
- Entryway or proxy in front of the PDS: probe the PDS origin of the DID document. For a bsky.social Account the DID document names the PDS host itself (such as `*.host.bsky.network`), not the `bsky.social` entryway, so the entryway is not on the path (not checked in this spike: live step 1). If a host puts an entryway or a reverse proxy in front, it can answer for the PDS: 401, 404, 429, 502 or its own 400. None of these carries the "Invalid com.atproto.space.listSpaces params" message, so the worst case is a false no, never a false yes. A later PDS that checks authentication first would also give a false no.
- Rule for `SpaceHost.supportsSpaces(pdsUrl)`:

  | Answer | Meaning |
  |---|---|
  | 400, `error: "InvalidRequest"`, message starts with `Invalid com.atproto.space.listSpaces params` | **yes**: show the Space line |
  | 401 (any error name), 501 `MethodNotImplemented`, 400 with a message that starts with `No service configured for` | **no**: hide the Space line |
  | anything else: another 400 message, 404, 429, 5xx, a time-out, a network error, a body that is not JSON | **unknown**: hide the Space line, and probe again at the next check |

  Cache yes and no per PDS origin for a day; do not cache unknown. The PDS origin comes from the DID document of the linked Account. Call it through the SSRF-safe fetch (the URL comes from a DID document).
- The beta post says "Over 1,300 PDS hosts have spaces support enabled within 24 hours", Bluesky included ([post](https://atproto.com/blog/the-spaces-public-beta-is-now-live)) [spec].

## 3. W1: the server is the only writer

**Answer: feasible. `applyWrites` returns the CID of each record but no rev, and has no `swapRecord`. Map the instance to the Space with a per-Account outbox in SQLite, the last Space rev read, the (collection, rkey, CID) set of the Space, and the agreed state of each record.** [code]

- No swap: the transactor has a `swapCid` check, but "No space lexicon offers a swap yet" ([`transactor.ts` L247–249](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/pds/src/actor-store/space/transactor.ts#L247-L249)). ATO-226 follows it.
- Create fails on an existing record (`RecordAlreadyExists`) and update on a missing one (`RecordNotFound`). One such write makes the whole `applyWrites` call fail. So the server sends `#create` only for a record it has never written, `#update` for the rest, and on either error reads the record and sends again (create ↔ update).
- Revs: each commit gets a new Space rev. `applyWrites` does not return it. The server reads it from `listRepoOps` (`commit.rev`) or `getLatestCommit`.

Proposed shape for `SpaceSync` (to settle in ATO-216 and later):

- **Outbox**: each instance write of an Account with a Space adds a row `(account, instance rev, collection, rkey, op)` in SQLite, in the same transaction as the write. A worker sends the rows in order, in `applyWrites` batches, and deletes them after success. After a restart, the worker starts again from the rows that are left. The first copy is the same outbox, filled with every record.
- **Lock**: one worker per Account at a time (an in-process lock keyed by Account; one process per instance, ADR 0007).
- **State per Account**:
  - `spaceRev`: the last `commit.rev` read.
  - The Space set: one row `(collection, rkey, cid)` for **every** record in the Space, as the host sees it. This includes the records that atomes skips (a record that fails the atomes lexicon check, or a collection atomes does not know): the host hashes them too, so without them the hash can never match. The server updates the set from the ops it reads (`prev` out, `cid` in) and rebuilds it at each full read. The 2,048-byte LtHash state of the set (`RepoCommit`, `@atproto/space`) can be stored next to it, so the check of section 4 does not hash every row again.
  - Per record, the **agreed state**: the last state that the instance and the Space agreed on, a CID or "deleted" (a delete has no CID). It moves after a server write (the `cid` that `applyWrites` returned, or "deleted" after its own `#delete`), after each outside op that the server applies to the instance, and after a full read. An op that the server skips because it fails the atomes lexicon check does not move it: the instance did not take it.

  No rev mapping is needed beyond this: the instance rev stays the device sync rev (ADR 0012); the Space rev only says how far the server has read.

## 4. W2: reading outside writes with `listRepoOps`

**Answer: `listRepoOps?space&repo&since=<rev>&limit≤1000&cursor&excludeValues` gives the ops after `since`, oldest first, with the commit at the end. The reference PDS keeps the log until account migration or `clearRecords`, but a host may cut it, and `listRepoOps` does not say so: compare the set hash with `commit.data` after the last page. An op has no author: compare the newest op of each record with its agreed state.** [spec, code; bsky.social not checked]

- Output: `{ ops: [{ rev, collection, rkey, cid | null, prev | null, value? }], commit: { ver, repo, space, rev, data }, cursor? }` ([`listRepoOps.json`](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/lexicons/com/atproto/space/listRepoOps.json)). `cid: null` is a delete. `value` is left out for a delete, with `excludeValues`, or when the record changed again since (read the newest op for it). The cursor is `rev/idx`.
- Errors: `InvalidCursor`, `SpaceNotFound`, `RepoNotFound`, `RepoTakendown`, `RepoSuspended`, `RepoDeactivated`, `InvalidSpaceMac`.
- Auth: the reader's OAuth session with `read_self` is enough for their own repo; no space credential is needed ([`listRepoOps.ts` L19–28](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/pds/src/api/com/atproto/space/listRepoOps.ts#L19-L28)).
- Log length: no time-based pruning of `space_record_oplog` in the reference PDS. `importRepo` clears it and sets a new rev "so a syncer finds its set hash no longer matches and resyncs from the full repo"; `clearRecords` clears it too [code]. bsky.social could prune with a job outside this code: unknown.
- Truncation: `listRepoOps` reads the ops with a rev after `since` and does not check that `since` is still in the log. If the host removed the old end of the log and kept the new end, the last op still has the rev of the commit, so a rev check does not see the gap. The lexicon gives the check: the commit is "compared against its own set hash once it has applied the last page, which has no cursor" ([`listRepoOps.json`](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/lexicons/com/atproto/space/listRepoOps.json)) [spec]. `@atproto/space` does it with `RepoCommit`: `applyOp` removes `(collection, rkey, prev)` and adds `(collection, rkey, cid)`, and `matches(commit)` compares the SHA-256 of the LtHash state with `commit.data` ([`repo-commit.ts`](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/space/src/repo-commit.ts)) [code]. Rule:
  1. Apply every op of every page to the Space set of section 3, skipped records included.
  2. After the last page (no cursor), compute the hash of the set and compare it with `commit.data`.
  3. Match: save the set and `spaceRev = commit.rev`. Mismatch, or `InvalidCursor`: list the whole Space (`listRecords` per collection, or `getRepo`), rebuild the set from it, check the hash again, and replace the instance copy (the Space wins).
- Which ops to apply: no author, app or client field in `opEntry`. One read can hold several ops of one record, and a delete has no CID. So the server takes the **newest** op of each record in the read (ops come oldest first) and compares it with the agreed state of that record (section 3):
  - same state (newest op is a delete and the agreed state is "deleted", or newest op `cid` is the agreed CID): nothing to do. This covers the server's own writes;
  - anything else: apply the newest op to the instance (its `value`, or a delete), then move the agreed state to it. Only the newest op of a record has a `value`, so the older ops are never applied.

  Why the agreed state and not the last write of the server: the server writes A, another app writes B (applied), then the other app writes A again. Against the last server write (A), the last op would be skipped: the instance keeps B while the Space holds A, and the set hash still matches, so nothing heals it. The same happens with a server delete, an outside create (applied), then an outside delete. With the agreed state (B after the outside write), A is applied. Every op still goes into the set hash, applied or not.
- A record that fails the atomes lexicon check, or a collection atomes does not know: skip it for the instance (keep the instance copy), but keep its `(collection, rkey, cid)` in the Space set. Add 1 to a count per Account and collection in the log, never the content (ADR 0024).

## 5. Sync trigger

**Answer: `authorizeSpaceSync` with `notify` registers an HTTPS endpoint, and the PDS sends `notifySpaceUpdate` to it. Updates are best effort with no signature, and the registration ends after about 10 minutes. Keep notifications as a hint, read with the OAuth session, and keep a nightly read. Whether bsky.social sends them is not known.** [spec, code]

- Register ([`authorizeSpaceSync.json`](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/lexicons/com/atproto/space/authorizeSpaceSync.json)): input `{ space, credentialKey (P-256 did:key), delegationToken?, clientAttestation?, notify?: { endpoint (HTTPS base URL), token (≤ 512 chars) } }`, output `{ credential, spaceRev? }`. Errors: `SpaceNotFound`, `SpaceDeleted`, `AccountNotAuthorized`, `AppNotAuthorized`, `NotAuthorized`, `InvalidDelegationToken`, `InvalidClientAttestation`, `RegistrationNotConfirmed`, `RepoTakendown`, `RepoDeactivated`.
- Under the personal policy only the space authority is a member. The server gets a delegation token with `getDelegationToken({ space })` on the reader's OAuth session (needs `read`; the token lasts 60 s and works once), then calls `authorizeSpaceSync`.
- Before it registers, the PDS calls `POST {endpoint}/xrpc/com.atproto.space.confirmRegistration` with `{ space, token, challenge }`, and wants `{ challenge }` back (10 s, SSRF-safe fetch: public hosts only). So development and E2E need `SPACE_HOST=fake`.
- Updates: `POST {endpoint}/xrpc/com.atproto.space.notifySpaceUpdate` with `{ space, token, update }`, where `update` is `#repoWrite { repo, repoRev, data, spaceRev, prevSpaceRev? }`, `#repoRemoved`, `#spaceDeleted {}` or `#registrationExpired { spaceRev }`.
- Authentication: the token in the body only. No service auth and no signature in the code ([`space-notifications.ts`](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/pds/src/space-notifications.ts)). The post "A Jetstream for Spaces" (2026-11-06) says "space authorities send signed notifications" ([post](https://atproto.com/blog/space-sync#:~:text=space%20authorities%20send%20signed%20notifications)): the code of the PDS does not sign them.
- Delay and delivery: sent right after the commit, one try, 10 s time-out. The registration ends with the space credential: 600 s by default, 3600 s at most ([`credential.ts` L37, L81](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/space/src/credential.ts#L37-L81)). The first update after the end is sent as `#registrationExpired`, retried at 1 min, 10 min, 1 h, 6 h, 12 h… for at least 72 h ([`space-notifications.ts` L39–46](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/pds/src/space-notifications.ts#L39-L46)). The `@atproto/lex-space` README says to renew then and catch up; a gap in `prevSpaceRev` means a missed update ([README L437](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/lex/lex-space/README.md?plain=1#L437)).
- `notifyCredentialsRevoked` goes from a space host to a repo host, with service auth, body `{ space, credentials: [jti] }` (1–100). It is never sent to atomes.

Proposed trigger:

1. On a valid notification (token matches the hashed token of the Account): read `listRepoOps` since `spaceRev` with the OAuth session. Never apply the notification payload itself. A forged notification only causes one more read.
2. On `#registrationExpired`: renew (`getDelegationToken`, `authorizeSpaceSync` with `notify`), then read.
3. On `#spaceDeleted`: confirm with a read (`SpaceNotFound`/`SpaceDeleted`), stop the sync, keep the instance copy, show it in Settings.
4. Safety net: a nightly job inside the server (not `scripts/watch.ts`, section 6) reads `getLatestCommit` for each Account with a Space and reads ops when the rev or `data` changed. A device sync also checks it, at most once a minute per Account.

Without notifications (bsky.social does not send them, or no public HTTPS endpoint), step 4 alone keeps the Space and the instance within a day, and within a minute while the reader uses the app.

## 6. Session

**Answer: yes, a nightly refresh keeps the session up to 2 years. On `invalid_grant` the OAuth client deletes the session; the server pauses the Space sync, keeps the outbox and asks for a new sign-in.** [code]

- The reference authorization server accepts a refresh while the session is younger than 2 years and the last refresh is less than 3 months old ([`token-manager.ts` L447–448](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/oauth/oauth-provider/src/token/token-manager.ts#L447-L448), [`oauth-constants.ts` L51–57](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/oauth/oauth-provider/src/oauth-constants.ts#L51-L57)). Each refresh moves the 3 months. Unchanged since spike 0003.
- `client.restore(did)` refreshes only when the access token expired. The nightly refresh must call `client.restore(did, true)` to force it ([`oauth-client.ts` L486–489](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/oauth/oauth-client/src/oauth-client.ts#L486-L489)). Nothing refreshes sessions at night today.
- `invalid_grant` on refresh: the client deletes the stored session and throws `TokenRefreshError` ([`session-getter.ts` L144](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/oauth/oauth-client/src/session-getter.ts#L144)). It can come at any time (revoked in the PDS settings, account moved, host reset). The server then keeps the outbox, stops reading, and Home asks the reader to sign in again (ADR 0024, "Session"). The delegation token and notification renewal need the session too.
- Today the AT Protocol session ends with the last browser session. Decision (2026-12-24): while the Space is on, the server keeps it after the last browser session closes, so the nightly refresh and the background sync go on; when the Space is off, it ends as today (ADR 0024, "Session").
- Only one process refreshes (`requestLocalLock`, ADR 0007): two refreshes at once revoke the session. `requestLocalLock` is a lock inside one process, and `scripts/watch.ts` is a separate process that never opens `auth.sqlite`. So the nightly refresh and the nightly Space read (section 5, step 4) are a job inside the server process, not part of the nightly watch.

## 7. Limits and the time to copy 2,000 records

**Answer: per Account, 5,000 points an hour and 35,000 a day for Space writes (create 3, update 2, delete 1), apart from public repo writes. `applyWrites` takes 200 writes and 1 MB at most. 2,000 creates cost 6,000 points: the copy takes about 1 h 15 min at best, in at least 10 calls.** [code; bsky.social values not checked]

- Limits ([`rate-limits.ts` L72–82](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/pds/src/rate-limits.ts#L72-L82)): `space-write-hour` 5,000 points, `space-write-day` 35,000 points, keyed by DID. The Space `putRecord` costs 2 points. There is also a limit of 3,000 requests per 5 minutes per IP.
- Batch: `MAX_WRITES = 200` ([`applyWrites.ts` L21](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/pds/src/api/com/atproto/space/applyWrites.ts#L21)) and a JSON body of 1 MB at most. A Label with 500 Works is about 30 KB, so batches must also be cut by size.
- 2,000 records: 8 calls of 200 creates use 4,800 points in the first hour (1,600 records); the last 400 go after the window resets. `putRecord` ×2,000 costs 4,000 points but takes 2,000 calls.
- The limit is shared with every other app of the reader that writes to a Space. Proposed budget: at most half the hourly points (about 800 creates an hour), so 2,000 records take about 2.5 h. `goal` and `note` records count in the same budget: the rate per record does not change, only the total time grows with the record count (one Reading Goal a year, one Private Note per Work that has one). On 429, wait for the `ratelimit-reset` header.
- Steady state is far below: a reader who changes 100 records a day uses about 200 points.

## 8. Delete, export and account migration

**Answer: `deleteSpace` removes the records, blobs, members, writers, notification registrations, op log and repo, keeps a tombstone, and sends `#spaceDeleted` to registered syncers. `getRepo` returns a STAR file. Migration moves the Space under the same ref, clears the op log and ends the OAuth session.** [spec, code]

- The delete of an Account with no activity for 2 years (ADR 0016, amendment 2026-12-22) keeps the reader's Space: it is on the reader's own PDS, and only the reader deletes it (owner decision, 2026-12-24; ADR 0024, "Delete and export").

- `deleteSpace` needs `manage=delete` and the caller must be the space authority. A second call returns with no error ([`deleteSpace.ts` L30–37](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/pds/src/api/com/atproto/space/deleteSpace.ts#L30-L37)). `createSpace` with the same `skey` later makes an empty Space (section 1).
- `getRepo` returns `application/vnd.dasl.star`, with `read_self` for the reader's own repo. The atomes export stays one file from the instance (ADR 0016); the STAR file is only useful for a full resync.
- Migration: the tool exports `exportSpaceMeta` (policy, policy state, writers; no notification registrations ([`space-meta-archive.ts` L32](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/space/src/space-meta-archive.ts#L32))) and `getRepo` from the old PDS, then calls `importSpaceMeta` (needs `manage=create` and `manage=update`) and `importRepo` on the new PDS. The ref stays `at:space/{did}/…` because it holds the DID. `importRepo` clears the op log and sets a new rev, so `listRepoOps` since the old rev does not match: the server resyncs the whole Space (section 4). The OAuth session belongs to the old PDS, so the reader signs in again (section 6) and the server registers for notifications again.

## 9. Package changes

**Answer: `@atproto/lexicon` 0.7.25 has no breaking change. `@atproto/oauth-client-node` 0.6 changes the key types and 0.7 changes the default `safeFetch`. `@atproto/api` 0.34 types `fetchHandler` as a path only, which the repo already uses. Not run here: the package change is ATO-215 (PR #207), which installs `lexicon` 0.7.25, `oauth-client-node` 0.6.1, `syntax` 0.8.0 and `fetch-node` 0.6.1. `oauth-client-node` 0.7.0 and `@atproto/api` come with the `SpaceHost` adapter, if it needs them.** [code]

| Package | Repo now | Target | What changes for atomes |
|---|---|---|---|
| `@atproto/lexicon` | `^0.7.19` | 0.7.25 | Patches only. 0.7.23 adds the `space-ref` format and `space` definitions; 0.7.24 makes `lexToIpld` and friends non-recursive ([CHANGELOG](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/lexicon/CHANGELOG.md)). `Lexicons` and `parseLexiconDoc` (`records.ts`, `profile-record.ts`) keep their API |
| `@atproto/oauth-client-node` | `^0.5.16` | **0.6.1** now (PR #207); 0.7.0 with the adapter, if needed | 0.6.0 ([#6148](https://github.com/bluesky-social/atproto/pull/6148)): `Key`, `Keyset`, `JoseKey` no longer generic; the `Key` constructor validates the JWK and freezes it; `Key#isActive()` removed; `clockTolerance` in seconds. The cast `Parameters<typeof JoseKey.fromJWK>[0]` in `oauth.ts` may need a change, and the private key setting must pass `jwkSchema`. 0.7.0 ([#6213](https://github.com/bluesky-social/atproto/pull/6213)): the default `safeFetch` refuses `http:` and private addresses; `oauth-client` 0.12 makes `safeFetch` required outside browsers (the default covers it) and removes the protected `createSession` (the repo does not subclass). Through `oauth-client` 0.10: a malformed stored session is deleted and reported, not a `TypeError` ([CHANGELOG](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/oauth/oauth-client-node/CHANGELOG.md)) |
| `@atproto/api` | not used | 0.34.2 or later, with the adapter (PR #207 does not add it) | New. 0.34.0 ([#5593](https://github.com/bluesky-social/atproto/pull/5593)) types `fetchHandler` as a path only (`/${string}`); use `fetch()` for another origin. `public-repo.ts` and `oauth.ts` already pass a path. 0.33.0 only adds post history; 0.34.2 only bumps lexicon and xrpc ([CHANGELOG](https://github.com/bluesky-social/atproto/blob/ffb1c16a9db8ce50130efab334747d501015afb2/packages/api/CHANGELOG.md)) |

`@atproto/lex-space` 0.2.0 (`SpaceClient`, `SpaceReader`) handles space credentials, delegation and notification renewal. ATO-216 can use it in the `SpaceHost` adapter instead of writing that flow; it needs both `fetch` and `safeFetch`.

## Recommendation on W1 and W2

**W1 (server is the only writer): go.** It is the only safe choice without `swapRecord`. Devices keep writing to the instance (409 on a stale write, ADR 0012).

**W2 (read outside writes, the Space wins): go, with the newest-op filter, the set-hash check after each read and the full resync.** The risk is an app other than atomes that writes `app.atomes.*` records to the reader's `app.atomes.library` Space, and that the reader allowed to. Today no such app is known, so the chance is low. The impact per record type, if such an app and atomes write the same record at about the same time (one change is lost, no error):

| Record type | What a lost change costs | Risk |
|---|---|---|
| `label` | The whole list of Works is replaced: Works added or removed by the other side are lost | **High** |
| `note` (Private Notes) | Free text replaced | High |
| `loan` | Borrower name or return date lost | Medium |
| `copy` | Owned state or Edition fields lost | Medium |
| `readingStatus` | Status or dates lost | Medium |
| `toBuy` | One To Buy line comes back or goes | Low |
| `follow` | One Series followed or not | Low |
| `goal` | One yearly goal number | Low |

Until ATO-226 ships `swapRecord`: send each Label write as soon as it is made (no batching delay), and read ops before each Label write when the last read is older than a minute.

## To check with the test account

Each step runs on staging (public HTTPS), with the test account on bsky.social. The build uses the default until the step is done.

| # | Step | Expected | Ticket that depends on it | Default until then |
|---|---|---|---|---|
| 1 | Read the PDS host from the DID document of the test account. `curl -i 'https://<PDS host>/xrpc/com.atproto.space.listSpaces?limit=0'` with no token; then the same call without `?limit=0`; then `?limit=0` on `https://bsky.social` (the entryway) | With `limit=0`: 400, `error: "InvalidRequest"`, message `Invalid com.atproto.space.listSpaces params: …`. Without it: 401 (so 401 alone tells nothing). Entryway: any answer, written down | ATO-216 (capability check) | The rule of section 2; unknown hides the Space line |
| 2 | Sign in with the space scope of section 1 (client metadata updated on staging); screenshot the consent screen | No `invalid_scope` without a published lexicon; card "Spaces" | ATO-216 (Settings lines, sign-in) | Named collections, no lexicon published |
| 3 | `createSpace` (personal, `skey=self`), `putRecord`, `getRecord`, `listRecords`, `applyWrites` with 200 creates, `deleteSpace` | Outputs and errors as in section 1 | `SpaceHost` adapter | Shapes of section 1 |
| 4 | Read the `ratelimit-*` headers of an `applyWrites` call | `ratelimit-limit: 5000` for the hour | Background copy | 5,000/h and 35,000/day, half used |
| 5 | `authorizeSpaceSync` with `notify` to the staging endpoint; write a record from another client; wait 10 min and write again | `confirmRegistration` call, then `#repoWrite`, then `#registrationExpired` | `SpaceSync` trigger | Nightly read and device check only |
| 6 | `listRepoOps` with no `since` on the test Space after a week; build the set hash from the ops (`RepoCommit.applyOps`) and compare it with `commit.data` | The first op of the week is still there; the hash matches | `SpaceSync` truncation handling | Set-hash check after each read; full resync on a mismatch |
| 7 | Revoke the app in the bsky.social settings, then run the nightly refresh job of the server | `invalid_grant`, session deleted | Session handling | Pause sync, ask to sign in again |

## Risks and open questions

| # | Item | Impact | Next step |
|---|---|---|---|
| 1 | No call was run, on a local PDS or live (sandbox blocked the local PDS run) | Shapes come from lexicons and code, not from a response | Steps 1–7 above; the `SpaceHost` fake follows the lexicons |
| 2 | bsky.social settings (rate limits, log pruning, notification sending) are not public | Copy time and trigger may differ | Steps 4–6 |
| 3 | `goal` and `note` came after the first ADR 0024 draft | A collection added later needs a new sign-in for each reader | Decided 2026-12-24: both are in the scope (8 types) |
| 4 | Notifications carry no signature | A forged call could make the server act | Treat a notification as a hint; read with the OAuth session; random token per Account, stored hashed |
| 5 | The copy of a large Library takes hours | The reader waits; Settings must show progress | Background outbox, half the hourly budget |
| 6 | Batches over 1 MB fail | Copy stops on large Labels | Cut batches by size as well as by 200 writes |
| 7 | The spec page is not written yet; it points to proposal 0016 ([spec](https://atproto.com/specs/space)) | The beta can still change | Pin package versions; read the CHANGELOG at each upgrade |
| 8 | The capability probe rests on the order of the checks (parameters before authentication) in the XRPC server | A host with an entryway in front, or a later PDS that checks authentication first, gives a false no: the reader does not see the Space line | Live step 1; unknown and no both hide the line, so no false yes |
| 9 | The set hash covers every record in the Space, skipped records included | A server that keeps only the records it stores never matches, and reads the whole Space each time | Keep `(collection, rkey, cid)` for every record (section 3) |

## Method

- Cloned `bluesky-social/atproto` at `ffb1c16` and `bluesky-social/atproto-website` at `1715cd5` in a scratch folder outside the repo. Read the space lexicons, `packages/pds/src/api/com/atproto/space/*`, `packages/pds/src/actor-store/space/*`, `packages/pds/src/space-notifications.ts`, `packages/pds/src/rate-limits.ts`, `packages/oauth/oauth-scopes`, `packages/oauth/oauth-provider`, `packages/oauth/oauth-provider-ui`, `packages/oauth/oauth-client`, `packages/space`, `packages/lex/lex-space` and the CHANGELOGs.
- `npm view` on 2026-12-24 for the versions in the TL;DR. Installed `@atproto/api` 0.34.2, `@atproto/dev-env` 0.10.3 (PDS 0.7.3), `@atproto/lex-space` 0.2.0, `@atproto/lexicon` 0.7.25, `@atproto/oauth-client-node` 0.6.1 and `@atproto/oauth-scopes` 0.6.0 in the scratch folder, and read the published code: `ComAtprotoSpaceNS` of `@atproto/api` 0.34.2 has `applyWrites`, `authorizeSpaceSync`, `clearRecords`, `confirmRegistration`, `createRecord`, `createSpace`, `deleteRecord`, `deleteSpace`, `exportSpaceMeta`, `getBlob`, `getDelegationToken`, `getLatestCommit`, `getRecord`, `getRepo`, `getSpace`, `importRepo`, `importSpaceMeta`, `listBlobs`, `listRecords`, `listRepoOps`, `listSpaces`, `listWriters`, `notifyCredentialsRevoked`, `notifyRepoUpdate`, `notifySpaceUpdate`, `putRecord`, `removeWriter`, `updateSpace`; PDS 0.7.3 has the `space-write-*` limits and `MAX_WRITES = 200`.
- A script to start a dev-env PDS with a throwaway account and run the calls of sections 1, 2, 4, 7 and 8 was written in the scratch folder; the agent sandbox refused to run it. No credential was used and no account was made on a public host.
