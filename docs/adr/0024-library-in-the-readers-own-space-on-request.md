# The reader's Library in their own Space, on request

Status: proposed (2026-12-07). Amends ADR 0003, ADR 0012, ADR 0016 and ADR 0022. Waits for spike 0008 (ATO-209). To be built in milestone "M17 · Spaces", after "M15 · Profiles".

ADR 0016 dropped Spaces: the alpha could break or wipe data, and the target reader has no AT Protocol Account. On 2026-12-01 the Spaces public beta went live on Bluesky and most other PDS hosts ([post](https://atproto.com/blog/the-spaces-public-beta-is-now-live)). Its changes are "minimized and managed as though production software depends on it" ([post](https://atproto.com/blog/getting-ready-for-the-spaces-public-beta)), and it is in stable packages (`@atproto/api` 0.33.0, `@atproto/lexicon` 0.7.23). Decision (grilling of 2026-12-07, rounds 1–2): **a reader with a linked AT Protocol Account can ask to keep their Library in a Space of their own. The instance stays the default and keeps a working copy. In a conflict, the Space wins.**

## Where the Library lives

- A reader with no AT Protocol Account: on the instance, as today (ADR 0012, ADR 0016).
- A reader with a linked AT Protocol Account: on the instance too, by default. In Settings, the reader can press "Copy to my Space". From then on, their Space is the home of their Library, and the instance keeps a working copy. Nothing is copied without that press, also when a reader links an AT Protocol Account later.
- The instance always keeps the full Library, because the nightly watch (ADR 0023), Gift Check, Guests and the Shared Audience (ADR 0022) run on the server. So a Space gives the reader ownership and a copy that does not depend on the instance. It gives no privacy from the instance.
- A Space gives access control, not encryption: "Space data is not end-to-end encrypted (E2EE), and does not provide cryptographic guarantees of confidentiality" ([spec](https://atproto.com/specs/space)). The PDS host can read it (ADR 0003).

## The Space

- One personal Space per reader, space type `app.atomes.library`. It holds the 6 record types of ADR 0010: copy, readingStatus, follow, toBuy, label and loan. Records keep their lexicons and keys, so the copy is a copy, not a conversion (ADR 0012).
- Loans keep the names of people who are not readers. They stay Private in the Space, as on the instance.
- Guests from other instances (a members space) are out of scope: a later ADR. M15 keeps the Guest model ready for a DID.

## Writes and conflicts

- Space writes have no `swapRecord` ([#5736](https://github.com/bluesky-social/atproto/issues/5736), open on 2026-12-07). So the server is the only atomes writer to the Space. Devices write to the instance as today, and the instance refuses a stale write (409, ADR 0012). Then the server writes to the Space, with one lock per Account.
- The server reads outside writes with `com.atproto.space.listRepoOps` since the last rev it knows. **The Space wins**: an outside change replaces the instance copy. If the host has truncated the log, the server lists the whole Space again (`getRepo`).
- An outside record that fails the atomes lexicon check does not replace the instance copy. The server skips it and logs only a count, never the content.
- Without `swapRecord`, an app other than atomes can overwrite a change that atomes made. The highest risk is a Label, which holds a list of Works. When `swapRecord` ships, the server sends it.

## Opt-in and opt-out

- Settings, group "Your data". A reader whose AT Protocol Account is on a PDS with Spaces sees "Copy to my Space". A reader with no linked AT Protocol Account sees one line: "Link an AT Protocol Account to also keep your Library in your own Space." A reader whose PDS has no Spaces sees nothing.
- The sign-in scope does not change. The `space:app.atomes.library` permission is asked only after the button, with a new AT Protocol sign-in. Since ATO-76 (ADR 0013, amendment 2026-12-22) a sign-in asks for `atproto` only, plus write access while the Account publishes: a new sign-in replaces the scopes of the one before, so the Space sign-in, and each sign-in after it, must ask again for every permission the server still uses.
- Before that sign-in, a sheet gives 3 facts: the Library is copied to the reader's Space on <host>; <host> can read it; Atomes keeps its copy for alerts, Gift Check and the Profile.
- The copy runs on the server in the background (`applyWrites` in batches, within the host rate limits), and it continues after a restart. Settings shows its progress. Writes made during the copy reach the Space after it. The reader can close the app.
- "Stop using my Space": the server stops sending. The records stay in the Space, because it is the reader's own PDS. The sheet offers "Also delete my Space data" (`deleteSpace`).
- To start again, the server first reads the Space (the Space wins), then sends the instance changes made since the stop.

## Session

- The server can write to the Space only while the OAuth session is valid: 2 years at most, and 3 months at most between refreshes (spike 0003). The nightly watch refreshes the session of each reader with a Space.
- When the session ends (2 years, revoked, `invalid_grant`), the Space writes wait on the instance, and Home asks the reader to sign in again with their AT Protocol Account. The Library stays complete on the instance meanwhile.

## Publishing

- Only a Public Profile goes to the reader's public repo, as ADR 0022 says. Shared Profiles and Guests are served by the instance from its copy.
- When Statistics show on a published Profile, `app.atomes.profile` gets their counts (Owned, read per year), computed again at each publish. Statistics stay computed on the device for the reader (ADR 0019).

## Delete and export

- The export stays one file from the instance (ADR 0016): the instance holds every record.
- Deleting the Account deletes the instance records, the Space (`deleteSpace`) and the public records on the PDS. If the session is no longer valid, the confirmation screen lists what stays on the PDS and how to remove it.

## Admin

- The Accounts part of the admin panel shows the number of Accounts with a Space, never which ones (ADR 0020).

## To verify in spike 0008 (ATO-209)

- The personal Space calls with the stable packages, the scope string, and the consent screen text; whether the `app.atomes.library` lexicon must be published before sign-in.
- How the server learns that a PDS supports Spaces before it asks for the scope.
- The `listRepoOps` log length on bsky.social, and how to tell atomes ops from other apps' ops.
- The `space-write-hour` and `space-write-day` limits, and the time to copy 2,000 records.
- What `deleteSpace`, `getRepo` and account migration do to the Space.

## Consequences

- ADR 0003: a Space comes back, as an option for readers with an AT Protocol Account, not as the default.
- ADR 0012 and ADR 0016: the instance stays the source of truth for readers without a Space, and the working copy for readers with one. "Moving to Spaces" comes back as an opt-in copy, not as a move.
- ADR 0022: "Space hosting moves to a later milestone" is this ADR.
- The Privacy notice must say that the PDS host can read the Space.
- `@atproto/lexicon` goes from `^0.7.19` to 0.7.23 or later, and `@atproto/api` 0.33 or later is added.

## Considered Options

- The Space for every reader with an AT Protocol Account, by default: rejected in the grilling. The reader chooses.
- The Space as the only store, with no copy on the instance (the plan of ADR 0003): rejected. The nightly watch, Gift Check, Guests and the Shared Audience need the Library on the server, and readers with no AT Protocol Account need the instance.
- Devices write to the Space directly: rejected while Space writes have no `swapRecord`. Two devices would overwrite each other with no error.
- Append-only records with TID keys, so that no write overwrites another: rejected. It breaks the "one per" record keys of ADR 0010 and changes the export.
- The instance wins on a conflict: rejected. The Space is the reader's own data; another app that the reader allows can change it.
