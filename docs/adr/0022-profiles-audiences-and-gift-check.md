# Profiles with three Audiences, Gift Check, and import of an export

Status: accepted (2026-11-28). Amends ADR 0003, ADR 0008, ADR 0016 and ADR 0020. To be built in milestone "M15 · Profiles". Amended 2026-12-22 (own records on the PDS, ATO-75). ADR 0024 (proposed, 2026-12-07) would amend it.

Today a reader can only copy some categories of their Library to the public repo of their AT Protocol Account (ADR 0003). No other reader of the instance can see anything, a reader with no AT Protocol Account can show nothing, a friend cannot learn whether a book is already owned before they buy it as a gift, and a reader cannot bring their export to another instance. A handoff on data ownership (2026-11-28) asked for a profile, a choice of hosting, privacy levels and a profile page. Decision (grilling of 2026-11-27 and 2026-11-28, rounds 1 to 7): **a reader can have a Profile with one Audience: Private, Shared or Public. What it shows is the same for every Audience. Gift Check is an option on every Audience. Only a Public Profile can also be published on the reader's AT Protocol Account. A reader can import an Atomes export into their Library.**

## Profile

- An Account has a Profile only after the reader sets a display name: 1 to 40 characters, not unique, changed at any time. Until then, no search finds the Account.
- A Profile has a random link. The reader can make a new link, and the old link then stops working. The email address and the Account Reference never show.
- Signed-in readers of the instance find Profiles by display name, whatever their Audience.

## Audience

- **Private** (the default): the reader and their Guests. Another reader of the instance who opens the link sees only the display name, "Ask to see", and Gift Check when it is on.
- **Shared**: every signed-in reader of the instance.
- **Public**: anyone, with no Account. It does not need an AT Protocol Account. A Public Profile page tells search engines not to list it (`noindex`) until the reader turns that off.
- Readers of other instances are not an audience: that needs federation or AT Protocol identities, a separate design.

## Guests

- A reader of the instance asks to see a Private Profile. The owner sees the requests in Profile settings, with a badge, and accepts, ignores or blocks each one. The person who asked sees "Asked" and never sees a refusal.
- When the owner accepts, the new Guest gets one email, if their Account has an email address. The Guest can turn this email off in Settings. This is the first email that is not a Sign-in Code (amends ADR 0016).
- The owner can remove a Guest at any time. Block stops new requests and Gift Check from that Account.

## What a Profile shows

- The reader turns six parts on or off: Owned books, Reading Statuses, To Buy, Loans, Followed Series, Statistics. All dates show (acquired, started, finished, lent, returned).
- A Loan never shows the borrower's name: it names a third person, as the reader typed it.
- Label names never show. A **Hidden** Work, Series or Label stays off the Profile. Hiding a Series or a Label hides each of its Works.
- The server sends a visitor only the records that the visitor may see. Statistics are computed only from those records (ADR 0019), so the numbers never count Hidden books. *(Changed on 2026-12-22: see the amendment "Statistics count the whole Library".)*

## Gift Check

- The reader turns it on or off, with any Audience. On a Public Profile, anyone with the link can use it. On a Shared or Private Profile, any signed-in reader of the instance with the link can use it, Guest or not.
- It checks one exact Edition (an ISBN) and answers *has it*, *has another Edition* (a Copy of another Edition of the same Work), *wants it* (the Edition is on To Buy) or *doesn't have it*. A Hidden Work answers *doesn't have it*, so there is no separate "protect" mark.
- Limits: 10 checks a day for each IP address (signed out) or Account (signed in) on each Profile, and 100 a day in total on each Profile. The limits are stored in SQLite, as the sign-in limits are (ADR 0016). They stop a visitor from rebuilding the Library one ISBN at a time.
- The reader sees only the number of checks in the last 30 days, never who asked or what.

## Hosting

- The Library stays on the instance (ADR 0016). The reader can turn on "Also publish on my AT Protocol Account". The switch shows only when the Audience is Public and an AT Protocol Account is linked.
- Everything on a PDS is public to the whole network, and a delete there is only a request to other services. So only a Public Profile writes to the PDS: the records the Profile shows, plus one new record `app.atomes.profile` (the display name and which parts show). Loans, Hidden marks, Guests and Gift Check settings never go to the PDS.
- When the Audience leaves Public, or the switch goes off, the server deletes those PDS records after a warning that copies held by others may stay.
- Space hosting moves to a later milestone. Spaces is only in beta, and a Space gives access control, not encryption (ADR 0003).

## Import

- A reader imports an Atomes export file (ADR 0016, CORE-55) into their Library. Atomes exports are the only source.
- The import merges with the Library that is there:
  - A record with the same key (Work, Series, ISBN or TID) keeps the version with the newer `updatedAt` or `createdAt`. On equal dates, the existing one stays.
  - An imported Copy with the ISBN of an existing Copy but another key is kept, and the report lists it as a possible duplicate.
  - Labels with the same name become one Label with the Works and Series of both.
- A record that fails its lexicon check is skipped, and the report lists it.
- Identifiers stay as they are, `atomes:` ones too (ADR 0010: reader records are never rewritten).
- Profile settings come too, but the existing display name, parts and Gift Check switch stay, the imported Hidden marks are added, and the Audience becomes Private. Guests and identities do not come: Guests are Accounts of the old instance, and an identity must be proved again. So the export must hold the Profile settings.

## At the deploy

- Every Profile starts Private, including the readers who share categories today. The server deletes their records from the PDS and tells them once, in the app, that their Library is no longer public. A reader whose OAuth session has ended stays pending, as a failed share does today, until they sign in with their AT Protocol Account again.
- The privacy notice changes before the deploy: Profiles, Gift Check, the Guest email, and what a Public Profile shows.

## Consequences

- The operator can still read every Library, and the server reads the records to build a Profile and to answer Gift Check. Encryption on the device ("the operator cannot read") is out of this milestone: it would move both to the owner's device. Self-hosting stays the answer (ADR 0012).
- Readers now see other readers of the same instance. There is still no AppView: the instance reads its own store, not the network (amends ADR 0008).
- Sharing by category, its settings and its words in the app are replaced. "Shared" now names an Audience, not a public record on the PDS (amends ADR 0003).
- The admin panel shows the Audience of each Account, next to the totals (amends ADR 0020).
- Deleting an Account also deletes its Profile, its Guests, its requests, its blocks and its Gift Check counts.
- `app.atomes.profile` is a new public lexicon. It can change only in ways that stay backward compatible (ADR 0010).

## Considered Options

- Three storage modes (app database, public PDS, Space) as the handoff proposed: the public PDS mode, once Private data stays off it, is the sharing that exists today; the Space mode waits for a stable Spaces and gives no privacy from the PDS host.
- Four nested privacy levels (Private < with Gift Check < partly public < public): rejected. Who sees and what they see are two choices, and Gift Check is useful with every Audience.
- Gift Check at Work level, with no To Buy answer: rejected. A gift is one Edition, and "wants it" is the answer a friend needs most.
- A separate "protect" mark for Gift Check: rejected. A Work shown on the Profile has nothing to protect, and a Hidden Work must not leak through Gift Check.
- A unique profile name in the link (`/@julie`): rejected. A "name taken" answer tells who is on the instance.
- Keep the PDS records of readers who share today: rejected. Every reader starts Private, so nothing is public by an old choice.
- Import only into an empty Library, or refuse the whole file for one bad record: rejected. A reader who already started on the new instance must be able to bring the rest.
- Encryption on the device: postponed, see Consequences.

## Amendment 2026-12-22: an instance writes over and deletes only its own records on the PDS

The sync made the published collections on the PDS equal to what the instance wants, and deleted every other record there, whoever wrote it. Two instances signed in with the same AT Protocol Account (staging and production) then deleted the records of each other (ATO-75). Another writer could also change a record between the read of the sync and its write, and the write replaced that change with no check (ATO-198).

- **Each instance keeps the records it wrote** (`pds_record`: collection, record key and the CID of its last write). The sync, a record change, switching off, leaving Public and deleting the Account overwrite or delete only those. A record another writer made stays on the PDS, and so does a record of this instance that another writer changed since.
- **Each write names the version it replaces** (`swapRecord` of `com.atproto.repo.putRecord` and `deleteRecord`): the CID of the last write here, or null for a new record. When the record changed since, the PDS refuses the write (`InvalidSwap`). The sync then reads the record again and decides once more with the same rule. Refused a second time, it stops there and the reader stays pending.
- **A write whose answer is lost still counts.** Before each put, the instance keeps the content it sends. When the PDS applies the write and every answer is lost, the next sync finds a record with that content and takes it as written here, so leaving Public still deletes it.
- **A record of another writer at a key this instance wants**, with other content (the Profile record has the same key on every instance), is not written. The sync writes all the other records and the reader stays pending. With the same content, there is nothing to write.
- **Records published before this change**: an Account that published before the list existed takes every record of the published collections on its PDS as its own, once, at its next sync (the rule before this change). While sharing by category still has to delete its records for an Account (`sharing_pending`), publishing takes the Reading Statuses and Follows on the PDS as its own, as before, so a Hidden Work never stays public. From then on, the list decides.
- Consequence: when an instance stops publishing, the records another instance published stay public. Each instance unpublishes its own.
- Rejected: staging never writes to a real PDS (a staging test of publishing then needs its own AT Protocol Account anyway), and one AT Protocol Account publishes from one instance only (said in the docs, but nothing stops the second instance).

## Amendment 2026-12-22: Earlier Reads on a Profile and in an import (ATO-235)

A Reading Status now holds Earlier Reads (ADR 0019, amendment 2026-12-22). Decision of the owner, 2026-12-22:

- **Profile.** The Reading Statuses part shows the Earlier Reads of each Work with their days, with no new switch. The PDS record of a Public Profile holds them, and Profile Statistics count them. A Hidden Work stays off the Profile with all its reads.
- **Two Reading Statuses of one Work meet** (an import, or the repair of a Work the Catalog dropped, `scripts/repair-shared-works.ts`). The newer gives the status and the current read; on equal dates, the existing one stays. The Earlier Reads of both records join, and the finished current read of the older record joins too. A read with the same start and finish days as one already there counts once, the current read that stays included. Of the reads with no day, the larger number of the two records stays, so the same file imported twice changes nothing. The report counts a joined record as replaced.
- Accepted limit: a read the reader removed or corrected can come back from an old export.

## Amendment 2026-12-22: Statistics leave out the numbers of the parts that are off (ATO-242)

*(Replaced the same day: see the amendment of ATO-244 below.)* Statistics count only the records of the parts that are on, so a part that was off gave 0, and a visitor read it as "no book read". The number of a part that is off is now left out; a part that is on and empty still gives 0. "Read" and "Reading" need Reading Statuses, "Copies added" and "Owned" need Owned books, "Lent now" needs Loans (it counts the Copies of the Loans the page lists, with Owned books on or off), and "Followed Series" needs Followed Series. With no number left, Statistics say that there is nothing to show yet. The Settings hint says that Statistics count only the parts shown.

## Amendment 2026-12-22: the Rating on a Profile and in an import (ATO-234)

A Reading Status now holds the Rating of the Work (ADR 0010, amendment 2026-12-22). Decision of the owner, 2026-12-22:

- **Profile.** The Reading Statuses part shows the Rating of each Work, and its switch becomes "Reading Statuses and ratings". There is no new switch. The PDS record of a Public Profile holds the Rating when the part is on, and never when it is off. A Hidden Work stays off the Profile with its Rating.
- **Two Reading Statuses of one Work meet** (an import, or `scripts/repair-shared-works.ts`). The newer gives the Rating; when it has none, the Rating of the older stays. On equal dates, the existing one stays, as for the rest of the record.
- Accepted limit: a Rating the reader removed can come back from an older export that still holds it, because a record with no Rating cannot tell "removed" from "never given".

## Amendment 2026-12-22: Statistics count the whole Library (ATO-244)

This replaces the amendment of ATO-242 above. With Statistics on and another part off, a Profile first showed 0 for the numbers of that part, then left them out. Both hide numbers that the reader wants to show.

- **New rule.** With the Statistics part on, its six numbers (read, Copies added, owned, reading, lent, Followed Series) count the whole Library of the reader, whatever the other parts.
- **Hidden stays out.** The numbers are computed after the Hidden marks apply: a Hidden Work, and each Work of a Hidden Series or Label, is in no number.
- **What a visitor learns.** Statistics alone tell a visitor how many books the reader owns, reads, lends and follows, even with those parts off. They never tell which books. Settings say so next to the switches.
- **Records.** Nothing else changes: the server still sends a visitor only the records of the parts that are on, and the PDS record of a Public Profile holds no number. *(Changed on 2026-12-24: see the amendment of ATO-225.)*
- **The page.** The books show as covers in one card with a tab per part that is on. The Volumes of a Series in Owned books are one tile that opens. Each list goes by Series, then Volume number, then title. A cover is one the Catalog already stores: a visitor makes it ask no source.

## Amendment 2026-12-22: import from other apps (ATO-196, ATO-199)

Atomes exports are no longer the only source of an import. Other apps give a list of imported books (title, authors, ISBN, Reading Status, days, Earlier Reads, Rating, owned, review text: `src/lib/library/imported-book.ts`), and one source-neutral import matches and merges them (`src/lib/server/book-import.ts`). BookHive comes first (ATO-196); Goodreads and others use the same part later (ATO-199). Decisions of the owner, 2026-12-22:

- **BookHive.** Settings reads the public `buzz.bookhive.book` records of the linked AT Protocol Account, or of one the reader names, with `com.atproto.repo.listRecords` (no sign-in, GET only). The `buzz.bookhive.book` records never change. The imported Reading Statuses publish like the ones a reader adds by hand (a Public Profile shows them). The server reads at most 100 pages of 100 books, 40 MB and 60 s in all, refuses a page with more than 100 records, http, private addresses and redirects, and stops on a cursor it already asked.
- **Matching.** A book matches by its ISBN (ISBN-13, else ISBN-10) to an Edition the Catalog knows. The browser asks the Catalog for the ISBNs in small batches and shows how many books it found, did not find, or could not check (those can be checked again); the import then uses only what the Catalog stored. There is no title and author matching: a book with no ISBN, or one the Catalog does not know, is only listed in the report, with a link that opens Search with its title. No `isbn:` Work is made for it.
- **Statuses.** finished → *read*, reading → *reading*, abandoned → *abandoned*, wantToRead → *unread* (no Copy, nothing in To Buy). The status of a Volume goes to the Work of its Edition. The stars (1–10, the same scale as the Rating) and the earlier reads come too.
- **Owned.** `owned` makes a Copy of the Edition with the record's ISBN, with no acquired day, unless the Library already has a Copy with this ISBN.
- **Merge: the existing Reading Status wins.** No field of a BookHive record says when it last changed (`createdAt` stays on each update), so an existing Reading Status keeps its status, current read and Rating. Only the Earlier Reads join, with the finished current read of the book, and a Rating comes in when the Library has none (the join of the amendments above, existing first). Two books of one Work in the same list do the same: the first makes the Reading Status, the others join it, and the report lists them as possible duplicates.
- **Review texts (ATO-238, 2026-12-23).** A review text becomes the Private Note of its Work (ADR 0010, amendment (5)), only when that Work has no note, also for a book with no status (no Reading Status is made for it). An import never changes or joins a note. The text keeps its line breaks, with no spaces around it; the note takes the time of the import as `createdAt` and `updatedAt` (BookHive gives no day of the review). The report counts the texts added, and lists the title and reason of each one left out: the Work has a note already (the first book of a Work in the list fills it), or the text is over 10,000 characters (never cut; the server sends only its mark to the browser). A note that already holds the same text says nothing, so a second run is quiet and adds the texts the first one left out. The texts of books not found are only counted. The body of the import takes up to 48 MB: the BookHive read stops at 40 MB, and the list sent back is smaller than the records it came from, so one body always holds it.
- **A second run changes nothing**: no second Copy, no repeated read, no second note. A run that stops can start again with no harm.
- Rejected: matching by title and author (wrong Works, owner decision); taking the newer of two records by date (BookHive has no date of the last change).

## Amendment 2026-12-24: the PDS record of a Public Profile carries Statistics counts (ATO-225)

Decided in ADR 0024 ("Outside readers"). With the Statistics part on, the `app.atomes.profile` record of a published Profile also holds `counts`: `owned` (the Copies the reader has, an omnibus once) and `readPerYear` (the reads finished in each year, Earlier Reads included; a year with none and a read with no finish day are left out). They come from the same computation as the Profile page Statistics (`profileStatistics`), after the Hidden marks apply and whatever the other parts. `owned` is a number the page shows. The reads per year are not on the page, which shows only their total: with this record they become public for the first time. The server computes them again at each sync, and a single record change also brings the profile record in line. With Statistics off, the record holds no `counts`. The fields are optional (ADR 0010): an app that knows the older lexicon accepts the record. A reader's own Statistics stay computed on the device (ADR 0019).
