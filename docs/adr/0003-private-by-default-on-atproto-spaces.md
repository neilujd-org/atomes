# Private by default, stored in an atproto Space

Status: accepted. Amended by ADR 0022 (2026-11-28). ADR 0024 (proposed, 2026-12-07) would amend it.

The Library is Private by default; the reader chooses what to share, by category with per-Work exceptions. Ordinary AT Protocol records are readable by anyone and are broadcast to relays, so app-level sign-in can't protect them. Private records therefore go into a one-member atproto Space on the reader's PDS. Shared records are ordinary public records using the same record types, so sharing something means moving the record. We build on Spaces while it is still alpha (opened August 2026), against Bluesky's hosted alpha PDS with test data only, because the alpha may break or wipe data. Real data, our own PDS and other readers wait for the general release.

## Consequences

- The Space uses the `com.atproto.personalspace` policy: only the reader can read it. A Space gives access control, not encryption, so the reader's PDS operator can read Private records (spike `docs/spikes/0001-oauth-and-spaces-alpha.md`).
- Cover photos sent to the server for recognition are processed and deleted immediately. They are never stored and never used for training. Barcode scanning runs on the device. The only exception is when the reader explicitly chooses to use their photo as the cover of a book the Catalog doesn't know.

## Considered Options

- Everything public, like most atproto book apps: rejected, because the reader must be able to keep their reading private.
- Encrypting records before writing them publicly: rejected. Counts and timestamps still leak, other apps can't read them, and sharing keys across devices is hard.
- Device-only storage: rejected, because the Library must sync across the reader's devices.

## Amendment 2026-11-09: Spaces deferred

Private records go to a Space only after Spaces is generally released (trigger in ADR 0012). Until then they are stored by the Atomes instance. Private by default, sharing by category and Shared records as public PDS records are unchanged. The alpha work (`src/lib/space/`, spikes 0001 and 0002) stays as the reference for the move.

## Amendment 2026-11-13: no Space

Private records stay on the Atomes instance with no end date, and the alpha Space store is deleted (ADR 0016). Private by default, sharing by category and Shared records as public PDS records are unchanged. Sharing needs an Account with a linked AT Protocol Account.

## Amendment 2026-11-28: Profiles replace sharing by category

ADR 0022 replaces sharing by category. A reader has a Profile with one Audience (Private, Shared or Public) and Hidden Works, Series and Labels. "Shared" now names the Audience of every reader of the instance, not a public record on the PDS. Only a Public Profile can be published on the PDS. Private by default and "a Space gives access control, not encryption" are unchanged. Space hosting waits for a later milestone.

## Amendment 2026-12-22: Cover Photos stay on the instance

The exception above (a photo used as the cover of a book the Catalog doesn't know) is the Cover Photo (ATO-34). Like the other Private records, it is stored by the Atomes instance in `library.sqlite` (table `cover_photo`, keyed by Account and ISBN), never on the PDS: no blob scope, no new sign-in. Only the reader reads it, through `/api/photos`; a Profile, a Gift Check, a share picture, a Guest and the admin panel never show it. The device shrinks it to a JPEG of about 800 px and 100 KB with no EXIF before the upload; the server keeps at most 250 photos of at most 200 KiB per Account. It is in the export, and it is deleted with the last Copy of its ISBN and with the Account. Cost: `library.sqlite` and its backups grow, up to 50 MiB per Account.
