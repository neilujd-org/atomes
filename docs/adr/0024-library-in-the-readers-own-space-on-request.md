# The reader's Library in their own Space, on request

Status: accepted (2026-12-24), after spike 0008 (ATO-209, `docs/spikes/0008-spaces-beta.md`), which changed the scope, the sync trigger and the copy time. Owner decisions of 2026-12-24 on the record types, the session and the inactive-Account delete. Proposed 2026-12-07. Amends ADR 0003, ADR 0012, ADR 0016 and ADR 0022. To be built in milestone "M17 · Spaces", after "M15 · Profiles".

ADR 0016 dropped Spaces: the alpha could break or wipe data, and the target reader has no AT Protocol Account. On 2026-12-01 the Spaces public beta went live on Bluesky and most other PDS hosts ([post](https://atproto.com/blog/the-spaces-public-beta-is-now-live)). Its changes are "minimized and managed as though production software depends on it" ([post](https://atproto.com/blog/getting-ready-for-the-spaces-public-beta)), and it is in stable packages (`@atproto/lexicon` 0.7.25 and `@atproto/api` 0.34.2 have the `com.atproto.space.*` calls on 2026-12-24; spike 0008, section 9). Decision (grilling of 2026-12-07, rounds 1–2): **a reader with a linked AT Protocol Account can ask to keep their Library in a Space of their own. The instance stays the default and keeps a working copy. In a conflict, the Space wins.**

## Where the Library lives

- A reader with no AT Protocol Account: on the instance, as today (ADR 0012, ADR 0016).
- A reader with a linked AT Protocol Account: on the instance too, by default. In Settings, the reader can press "Copy to my Space". From then on, their Space is the home of their Library, and the instance keeps a working copy. Nothing is copied without that press, also when a reader links an AT Protocol Account later.
- The instance always keeps the full Library, because the nightly watch (ADR 0023), Gift Check, Guests and the Shared Audience (ADR 0022) run on the server. So a Space gives the reader ownership and a copy that does not depend on the instance. It gives no privacy from the instance.
- A Space gives access control, not encryption: "Space data is not end-to-end encrypted (E2EE), and does not provide cryptographic guarantees of confidentiality" ([spec](https://atproto.com/specs/space)). The PDS host can read it (ADR 0003), also the Private records: Private Notes, Reading Goals and Loans. The Space keeps them Private from other readers and apps; it does not hide them from the host.

## The Space

- One personal Space per reader, space type `app.atomes.library`, space key `self` (`createSpace` with `com.atproto.personalspace.policy`). Its ref is `at:space/{did}/app.atomes.library/self`. It holds 8 record types: the 6 of ADR 0010 (copy, readingStatus, follow, toBuy, label and loan), plus `goal` (ATO-200, the Reading Goals) and `note` (ATO-238, the Private Notes). Records keep their lexicons and keys, so the copy is a copy, not a conversion (ADR 0012).
- Decision (2026-12-24, spike 0008): `goal` and `note` came after the first draft of this ADR, and the Space holds them from the start. A collection added to the scope later needs a new sign-in for each reader. `profile` stays public (ADR 0022) and is not in the Space.
- Loans keep the names of people who are not readers. They stay Private in the Space, as on the instance; so do Private Notes and Reading Goals.
- Guests from other instances (a members space) are out of scope: a later ADR. M15 keeps the Guest model ready for a DID.

## Writes and conflicts

- Space writes have no `swapRecord` ([#5736](https://github.com/bluesky-social/atproto/issues/5736), open on 2026-12-07). So the server is the only atomes writer to the Space. Devices write to the instance as today, and the instance refuses a stale write (409, ADR 0012). Then the server writes to the Space, with one lock per Account.
- The writes go through a per-Account outbox in SQLite, filled in the same transaction as the instance write. A worker sends it in order in `applyWrites` batches (200 writes and 1 MB at most) and deletes each row after success, so the work continues after a restart. `applyWrites` returns each record CID but no rev. Per Account, the server keeps:
  - the last Space rev it read;
  - the Space set: `(collection, rkey, cid)` of **every** record in the Space, also the records it skips (they fail the atomes lexicon check, or their collection is unknown to atomes), because the host hashes them too;
  - per record, the **agreed state**: the last state that the instance and the Space agreed on, a CID or "deleted" (a delete has no CID). It moves after a server write (the CID that `applyWrites` returned, or "deleted" after its own delete), after each outside op that the server applies, and after a full read. An op skipped because it fails the atomes lexicon check does not move it.
- The server reads outside writes with `com.atproto.space.listRepoOps` since the last rev it knows, with the reader's OAuth session. An op has no author, and one read can hold several ops of one record. So the server takes the newest op of each record and compares it with the agreed state of that record: the same state (the same CID, or a delete when the agreed state is "deleted") means nothing to do. **The Space wins**: any other newest op replaces the instance copy and moves the agreed state. Comparing with the last server write instead would skip an outside write that comes back to that CID (or to "deleted"), and the set hash would not see it (spike 0008, section 4).
- `listRepoOps` does not check that `since` is still in the log, so a host that cut the old end of the log gives no error, and the last op still has the commit rev. After the last page (no cursor), the server applies every op to the Space set and compares the hash of the set (LtHash, as `RepoCommit.matches` of `@atproto/space`) with `commit.data`. On a mismatch, or on `InvalidCursor`, it lists the whole Space again, rebuilds the set, and replaces the instance copy (spike 0008, section 4).
- An outside record that fails the atomes lexicon check does not replace the instance copy. The server skips it, keeps its `(collection, rkey, cid)` in the Space set, and logs only a count, never the content.
- Without `swapRecord`, an app other than atomes can overwrite a change that atomes made. The highest risk is a Label, which holds a list of Works (spike 0008, risk per record type). The server sends a Label write without delay, and reads the ops first when the last read is older than a minute. When `swapRecord` ships (ATO-226), the server sends it.

## Sync trigger

- Notifications: the server registers with `com.atproto.space.authorizeSpaceSync` and `notify` (an HTTPS endpoint and a random token per Account, stored hashed). The PDS calls `confirmRegistration` first, then sends `notifySpaceUpdate`.
- A notification is a hint only: it carries no signature, only the token, and is sent once. The server never applies its content: it reads `listRepoOps` with the OAuth session. On `registrationExpired` (the registration ends with the space credential, 10 minutes by default) the server registers again, then reads. On `spaceDeleted`, it checks with a read, stops the sync and keeps the instance copy.
- Safety net: a nightly job inside the server (see "Session") reads `getLatestCommit` for each Account with a Space, and a device sync does it at most once a minute per Account. With no notifications (a host that does not send them, or no public HTTPS origin), the Space and the instance still meet within a day, and within a minute while the reader uses the app.

## Settings and seams

- `SPACES=on|off`, off by default. With `off`, no Space line shows in Settings and no Space call is made.
- Capability check per PDS: an unauthenticated `GET {pds}/xrpc/com.atproto.space.listSpaces?limit=0` (the PDS origin of the DID document). A PDS with Spaces checks the parameters before the authentication; a PDS without Spaces sends an unknown method to its AppView, which asks for authentication first. So:
  - **yes**: 400 `InvalidRequest` with a message that starts with `Invalid com.atproto.space.listSpaces params`;
  - **no**: 401, 501 `MethodNotImplemented`, or 400 `No service configured for …`;
  - **unknown**: anything else (an entryway or proxy in front of the PDS, 404, 429, 5xx, a time-out). Unknown does not show the Space line.

  Yes and no are kept a day per PDS origin; unknown is not kept. A plain unauthenticated call gives 401 on both kinds of PDS, so it tells nothing. No server field says it (spike 0008, section 2).
- `SPACE_HOST=fake`, for development and E2E only: an in-memory Space host. A built server ignores it. The PDS can only notify a public HTTPS endpoint, so the notification path is tested against the fake.
- Seams: `SpaceHost` (the PDS calls: adapter and fake) and `SpaceSync` (outbox, reads, trigger).

## Opt-in and opt-out

- Settings, group "Your data". A reader whose AT Protocol Account is on a PDS with Spaces sees "Copy to my Space". A reader with no linked AT Protocol Account sees one line: "Link an AT Protocol Account to also keep your Library in your own Space." A reader whose PDS has no Spaces sees nothing.
- The sign-in scope does not change. The Space permission is asked only after the button, with a new AT Protocol sign-in. It names its collections, so no `app.atomes.library` lexicon must be published, and it does not change at a refresh (spike 0008, section 1):
  `space:app.atomes.library?skey=self&collection=app.atomes.copy&collection=app.atomes.readingStatus&collection=app.atomes.follow&collection=app.atomes.toBuy&collection=app.atomes.label&collection=app.atomes.loan&collection=app.atomes.goal&collection=app.atomes.note&manage=create&manage=delete`.
  The client metadata declares it, as the PDS refuses an undeclared scope. The granted scope is not this string: the PDS writes `authority=self` as the reader's DID and sorts the collections. So the server parses the granted `space:` scope and checks its parts (space type, authority, `skey`, collections, actions, `manage`); it never compares strings. Since ATO-76 (ADR 0013, amendment 2026-12-22) a sign-in asks for `atproto` only, plus write access while the Account publishes: a new sign-in replaces the scopes of the one before, so the Space sign-in, and each sign-in after it, must ask again for every permission the server still uses.
- Before that sign-in, a sheet gives 3 facts: the Library is copied to the reader's Space on <host>; <host> can read it; Atomes keeps its copy for alerts, Gift Check and the Profile.
- The copy runs on the server in the background (`applyWrites` in batches, within the host rate limits), and it continues after a restart. On the reference PDS, Space writes cost 5,000 points an hour per Account (a create costs 3), shared with the reader's other apps. The copy uses at most half of it: 2,000 records take about 2.5 hours. Settings shows its progress. Writes made during the copy reach the Space after it. The reader can close the app.
- "Stop using my Space": the server stops sending. The records stay in the Space, because it is the reader's own PDS. The sheet offers "Also delete my Space data" (`deleteSpace`).
- To start again, the server first reads the Space (the Space wins), then sends the instance changes made since the stop.

## Session

- The server can write to the Space only while the OAuth session is valid: 2 years at most, and 3 months at most between refreshes (spike 0003). A nightly job inside the server refreshes the session of each reader with a Space, with `client.restore(did, true)`: each refresh starts the 3 months again. The same job does the nightly Space read ("Sync trigger"). It is not the nightly watch (ADR 0023): `scripts/watch.ts` is a separate process that never opens `auth.sqlite`, and only one process may refresh a session (`requestLocalLock`, ADR 0007).
- Decision (2026-12-24): while the Space is on, the server keeps the AT Protocol session when the reader closes the last browser session. Without it, the background sync (outbox, reads, nightly job) stops. When the Space is off, the AT Protocol session ends with the last browser session, as today.
- When the session ends (2 years, revoked, `invalid_grant`), the Space writes wait on the instance, and Home asks the reader to sign in again with their AT Protocol Account. The Library stays complete on the instance meanwhile.

## Publishing

- Only a Public Profile goes to the reader's public repo, as ADR 0022 says. Shared Profiles and Guests are served by the instance from its copy.
- When Statistics show on a published Profile, `app.atomes.profile` gets their counts (Owned, read per year), computed again at each publish. Statistics stay computed on the device for the reader (ADR 0019).

## Delete and export

- The export stays one file from the instance (ADR 0016): the instance holds every record.
- Deleting the Account deletes the instance records, the Space (`deleteSpace`) and the public records on the PDS. If the session is no longer valid, the confirmation screen lists what stays on the PDS and how to remove it.
- Decision (2026-12-24): the delete of an Account with no activity for 2 years (ADR 0016, amendment 2026-12-22) keeps the reader's Space, because it is on the reader's own PDS. It ends the sync and the AT Protocol session, and deletes the instance records as for any Account. Only the reader deletes the Space: with "Delete my account" while the session is valid, or on their PDS.

## Admin

- The Accounts part of the admin panel shows the number of Accounts with a Space, never which ones (ADR 0020).

## Verified in spike 0008 (ATO-209)

Read in the atproto code and lexicons at [`ffb1c16`](https://github.com/bluesky-social/atproto/tree/ffb1c16a9db8ce50130efab334747d501015afb2); no call was run. The steps to check live with the test account are in the spike.

- The personal Space calls with the stable packages, the scope string, and the consent screen text: every call is in `@atproto/api` 0.34.2. `manage` is a parameter of its own, not an action. The consent screen shows a "Spaces" card with "app.atomes.library spaces you own". With named collections, no lexicon must be published.
- How the server learns that a PDS supports Spaces: the unauthenticated `listSpaces?limit=0` probe, which relies on the parameter check coming before the authentication ("Settings and seams").
- The `listRepoOps` log length and which ops to apply: the reference PDS prunes the log only at account migration and `clearRecords`; bsky.social is not checked. A cut log is found with the set hash in `commit.data`, not with the rev. The newest op of each record is compared with its agreed state (the last state the instance and the Space agreed on), not with the last write of the server.
- The `space-write-hour` and `space-write-day` limits: 5,000 and 35,000 points per Account (create 3, update 2, delete 1). 2,000 records cost 6,000 points, so the copy takes more than 1 hour.
- `deleteSpace` removes every record, the log and the registrations, and keeps a tombstone; `createSpace` with `self` makes it again, empty. `getRepo` returns a STAR file. Account migration keeps the Space ref, clears the log (the server lists the whole Space again) and ends the OAuth session (the reader signs in again).

## Consequences

- ADR 0003: a Space comes back, as an option for readers with an AT Protocol Account, not as the default.
- ADR 0012 and ADR 0016: the instance stays the source of truth for readers without a Space, and the working copy for readers with one. "Moving to Spaces" comes back as an opt-in copy, not as a move.
- ADR 0022: "Space hosting moves to a later milestone" is this ADR.
- The Privacy notice must say that the PDS host can read the Space, Private Notes included, and that the inactive-Account delete keeps the Space.
- Packages (ATO-215, PR #207): `@atproto/lexicon` goes from `^0.7.19` to 0.7.25, `@atproto/oauth-client-node` from `^0.5.16` to 0.6.1 (key types change in 0.6), `@atproto/syntax` to 0.8.0 and `@atproto-labs/fetch-node` to 0.6.1. `@atproto/api` (0.34.2 or later; `fetchHandler` takes a path only) and any newer version, such as `oauth-client-node` 0.7.0 (default `safeFetch` changes), come with the `SpaceHost` adapter.
- The client metadata declares the Space scope.

## Considered Options

- The Space for every reader with an AT Protocol Account, by default: rejected in the grilling. The reader chooses.
- The Space as the only store, with no copy on the instance (the plan of ADR 0003): rejected. The nightly watch, Gift Check, Guests and the Shared Audience need the Library on the server, and readers with no AT Protocol Account need the instance.
- Devices write to the Space directly: rejected while Space writes have no `swapRecord`. Two devices would overwrite each other with no error.
- Append-only records with TID keys, so that no write overwrites another: rejected. It breaks the "one per" record keys of ADR 0010 and changes the export.
- The instance wins on a conflict: rejected. The Space is the reader's own data; another app that the reader allows can change it.
