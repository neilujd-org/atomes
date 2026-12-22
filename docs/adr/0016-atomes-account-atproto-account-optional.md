# A reader has an Atomes Account; the AT Protocol account is optional

Status: accepted (2026-11-13). Supersedes ADR 0001. Amends ADR 0003, ADR 0011, ADR 0012 and ADR 0013. Amended by ADR 0020 (2026-11-20), ADR 0022 (2026-11-28), ADR 0025 (2026-12-07) and the amendment of 2026-12-22 (ATO-78). Built in milestone "M9 · Accounts". ADR 0024 (proposed, 2026-12-07) would amend it.

Atomes must serve readers who are not technical. A code audit on 2026-11-13 showed what the PDS does today: it is the only way to sign in, and it receives an optional public copy of the **Shared** records. Every record already lives on the instance (ADR 0012), nothing is read back from a PDS, and a person with no AT Protocol account, or whose DID is not on the allow-list, cannot enter. So the requirement costs the target reader an account they do not have and gives them nothing. Decision: the instance is the permanent home of the Library, a reader signs in to an Atomes **Account**, and an **AT Protocol Account** is an optional link that gives a second way to sign in and the right to share.

## The Library stays on the instance

- The move to Spaces (ADR 0012, "Moving to Spaces") is dropped. `library.sqlite` is the source of truth with no end date. The unused Space store (`src/lib/space/space.ts`, its fake and the Space lexicon) is deleted; the device copy and write queue in the same folder stay.
- The reader owns their data through an export of every record in one file (lexicon JSON) and a delete of the Account, both in Settings (CORE-55). Records keep the lexicons and keys of ADR 0010, so any atproto app can still read the export.
- Shared records stay ordinary public records on the reader's PDS (ADR 0003), written by the server (ADR 0013). Only an Account with a linked AT Protocol Account can share.
- Reading other readers' records is not a goal of this phase (ADR 0008 is unchanged).

## Accounts

- A random Account ID replaces the reader DID as the owner key: in every table of `library.sqlite`, in the browser session and in the device copy.
- An email address and a DID are identities of an Account. An Account has at most one of each, and an identity belongs to one Account only.
- The Account and identity tables live in `library.sqlite`, because it is backed up and `auth.sqlite` is not. `auth.sqlite` keeps sessions and Sign-in Codes, so losing it still only signs readers out. The OAuth session stays keyed by DID.
- A reader links a second identity from Settings only, and must prove it: a Sign-in Code for an email address, the OAuth flow for an AT Protocol Account. Two Accounts are never merged; an identity that already belongs to another Account is refused.
- `library.sqlite` and `auth.sqlite` get versioned migration steps, with the pattern of the Catalog (`src/lib/catalog/migrations.ts`). The steps run once at start, before any store opens. One step makes an Account for each DID that owns records and moves the records to it. It has no reverse: back up first.
- The device moves its copy and its write queue from the DID key to the Account key once, when the server first answers with the Account. A device that starts offline with the old saved account keeps the old key until then, so no unsent write is lost.

## Sign-in

- **Email address and Sign-in Code** is the first method, shown first. The code has 6 digits, lasts 10 minutes, works once and allows 5 attempts. It is stored as a hash. The limits per address and per IP are stored in SQLite, so a restart does not reset them. There is no password.
- Sign-in and sign-up are one flow, so the answer never tells whether an address has an Account.
- **AT Protocol sign-in** (ADR 0013) is the second method, shown below as "Bluesky or another AT Protocol account". The words PDS, DID and handle leave the text shown to the reader.
- The flow is written by hand in the instance's own tables. The session cookie of ADR 0013 is unchanged.
- The server sends the code through SMTP (Nodemailer), so the sender is one setting. First sender: Scaleway Transactional Email (in the EU, no daily limit); second choice: Brevo. The sender is a data processor and is named in the privacy notice.
- **Who may sign up**: one setting, `SIGN_UP=invite|open`, replaces `ALLOWED_DIDS`. In `invite` mode a new Account needs an **Invite**, a link that works once, for 14 days. The owner makes one with a script (`scripts/invite.ts`), with no limit. `open` comes later, with quotas and abuse limits. A self-hosted instance stays on `invite`.
- Amended 2026-11-17 (CORE-134): **a reader makes an Invite too**, in Settings. Limit: one invited Account for each reader. Once a person makes an Account with an Invite of a reader, that reader makes no more, even after that Account is deleted. A reader has one open Invite at a time: a new link cancels it, because the token is not stored and the link cannot be shown again. An Invite that expires unused does not count. An invited reader has the same right. `invite.made_by` holds the Account that made it (null for the script); the server checks the limit and makes the Invite in one transaction.

## Consequences

- The instance now stores an email address. The privacy notice, the export and the delete (CORE-55) are required before the first invited reader, as ADR 0012 already said.
- ADR 0001 said the app has no user table and no sign-up. It now has both: two small tables in the SQLite file that exists (ADR 0007), and no new service except the email sender.
- The operator of the instance can still read every Library (ADR 0012). Self-hosting stays the answer for a reader who does not accept that.
- Production sign-in is no longer limited by a DID allow-list (ADR 0011, ADR 0013): the Invite does that work.

## Considered Options

- Keep the AT Protocol account required, with "Sign in with Bluesky" and a link to create one: rejected. A reader who does not want a Bluesky account stays out, and the account gives them nothing while the Library lives on the instance.
- Keep the goal of ADR 0001 and wait for Spaces: rejected. Spaces has no release date, and the target reader has no PDS.
- Drop atproto: rejected. The sign-in exists and is tested, sharing needs it, and keeping it as an option costs nothing new.
- Keep the DID column and invent an identifier for email Accounts: rejected. A false DID would stay in every table and on every device.
- Give existing Accounts their DID text as ID, to skip the device move: rejected. The ID would look like a DID for good; the device move is small and can be deleted later.
- A sign-in link in the email: rejected. On iOS the link opens the browser, which shares no cookie with the app on the home screen.
- A code of 8 digits: rejected. 6 digits are easier to type on a phone; the attempt limit carries the security.
- Passkeys, or sign-in with Google or Apple: not now. A passkey can be added later as one more identity.
- An auth library (Better Auth): rejected. It owns its user and session tables, and the code flow is small.
- An email server on the Coolify host: rejected as first sender. Delivery from a new VPS address is not reliable, and a late code blocks sign-in. SMTP keeps this option open.

## Amendment 2026-11-20: Admins, the origin of an Invite, an Account with no Invite

ADR 0020 changes three points of this ADR, when milestone "M13 · Admin panel" is built:

- **Who makes Invites with no limit**: an Admin, in the admin panel, and the operator with `scripts/invite.ts`. An Invite keeps its origin (reader, Admin or script), and the limit of one invited Account for each reader counts reader Invites only.
- **An Account with no Invite**: an Admin adds an Account by its email address. The person then signs in with a Sign-in Code, as every reader does. Sign-in still never says whether an Account exists.
- **Delete**: an Admin can delete the Account of a reader, with the same sequence as "Delete my account".

## Amendment 2026-11-28: Profiles, the Guest email, import

ADR 0022 changes three points of this ADR, when milestone "M15 · Profiles" is built:

- **Sharing**: an Account with no AT Protocol Account can have a Public Profile, which the instance serves. The AT Protocol Account is needed only to publish the Profile on the PDS.
- **Email**: the server sends one more email, when a reader becomes a Guest. It goes only to an Account with an email address, and the Guest can turn it off in Settings.
- **Export and import**: the export also holds the Profile settings, and a reader can import an Atomes export into their Library (merge rules in ADR 0022).

## Amendment 2026-12-07: Access Requests

ADR 0025 adds a third way to an Account, when an instance sets `ACCESS_REQUESTS=on`: a person sends an Access Request (an email address and an optional message) from `/request-access`, and an Admin approves it, which adds the Account as an Admin's add does. The form gives the same answer for every address and sends no mail. `SIGN_UP` stays `invite`.

## Amendment 2026-12-22: the delete of an inactive Account (ATO-78)

The instance stores an email address, so it must not keep an Account for ever. The 2 years and the warning come from the CNIL advice as read in search extracts; the owner confirms the source before the merge.

- **The rule**: an Account with no activity for 2 years is deleted with the same full delete as "Delete my account". The 2 years count from its last active day (ADR 0020), else from its sign-up day: a browser session lasts 180 days, so the last sign-in would be too old for a person who uses the app.
- **The warning**: an Account with an email address gets one mail, in English and French (no Account language is stored), 30 days before the delete. The delete comes at 2 years and at least 30 days after the day the mail server took the mail; a failed mail deletes nothing and is tried again the next run. Any activity after the mail keeps the Account and ends the warning.
- **No email address**: an Account with an AT Protocol Account only is deleted at 2 years with no mail. Settings and the Privacy notice say so, and Settings offers to add an email address.
- **Never an Admin**, as in the admin panel. Each delete writes an Admin Log line with no Admin (`admin: null`) and the detail `inactive`.
- **Where it runs**: inside the server, at its first health check and then every 24 hours (`src/lib/server/inactive-accounts.ts`), because the full delete needs the OAuth client and the stores of the running server. No step on Coolify; a self-hosted instance does it too. A run again after a restart changes nothing.
- **Limits**: at most 20 warnings and 20 deletes a run, the oldest first, so a bug or a wrong clock cannot delete every Account in one night. A last active day, warning day or sign-up day that is empty, malformed or after today stops everything for that Account. Each Account is read again just before its delete.
- **Backups**: a restore can bring back a deleted Account with its old dates. The next run deletes it again if it is still due: at 2 years with no email address, else when its warning in the backup is at least 30 days old, or 30 days after a new warning.
