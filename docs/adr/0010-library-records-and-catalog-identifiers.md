# Library records: five record types, Catalog identifiers and record keys

Status: accepted. Amended by ADR 0017 (2026-11-14), ADR 0019 (2026-11-18), ADR 0021 (2026-11-23), the Reading Goal (2026-12-22) and Private Notes (2026-12-22).

The Library is stored as five record types, published as lexicons in `lexicons/app/atomes/` and listed in the Library Space (`app.atomes.library`). They follow ADR 0004 (own namespace, Editions by ISBN, Series by Catalog identifier) and ADR 0008 (an indexer can read them later without migration): records hold only ISBNs, Catalog identifiers and what the reader said, never data copied from the Catalog and never anything the app can compute.

| Record type | One record per | Record key | Holds |
|---|---|---|---|
| `app.atomes.copy` | Copy (two Copies of one Edition are two records) | TID | Edition ISBN, the Works it contains, Lent To (replaced by `app.atomes.loan`, see the 2026-11-09 amendment), acquired date, book details typed by the reader when the Catalog does not know the ISBN |
| `app.atomes.readingStatus` | Work | Work identifier | Work, ISBN of the Edition read, status (unread, reading, paused, read, abandoned; *paused* added 2026-12-22), optional start day (added by the 2026-11-18 amendment) and finish day |
| `app.atomes.follow` | Series | Series identifier | Series, anchor ISBN, optional `fromVolume`, status (following, dropped) |
| `app.atomes.toBuy` | Edition added by hand | ISBN-13 | ISBN |
| `app.atomes.label` | Label | TID | Name, the Works that carry it |
| `app.atomes.loan` | Loan (added by the 2026-11-09 amendment) | TID | Copy record key, borrower, lent date, return date once back |
| `app.atomes.goal` | Reading Goal of a year (added by the 2026-12-22 amendment) | The year (`2026`) | Year, number of books |
| `app.atomes.note` | Private Note of a Work (added by the 2026-12-22 (5) amendment) | Work identifier | Work, an ISBN of the Work, text |

Each record type also has a `createdAt` or `updatedAt` datetime.

## Identifiers

- **Edition**: the ISBN-13, 13 digits, no hyphens, valid check digit, prefix 978 or 979 but not 9790 (sheet music).
- **Series and Work**: a Catalog identifier `<scheme>:<value>`, chosen by the Catalog in this order (spike 0002, section 2):
  - `wd:Q…`: Wikidata.
  - `inv:<32 hex>`: Inventaire entity not yet in Wikidata.
  - `ol:OL…`: Open Library.
  - `atomes:<host>:<ULID>`: minted by a Catalog instance when no source knows the entity. The host keeps it unique across instances.
- **Work, when no Catalog identifies it**: `isbn:<isbn13>`, the one Work of that Edition. The Catalog learns the real Work later and links it.
- **An identifier never changes once a record uses it.** Each Catalog keeps `same_as` links (for example `atomes:catalog.example:01J…` = `wd:Q123`) and resolves both. It never rewrites reader records. A Catalog that cannot resolve an `atomes:` identifier (its host is gone) shows the Series from the reader's own records until a `same_as` link exists.
- **Edition Line is not stored.** A follow holds an anchor ISBN, an Edition in the Edition Line the reader collects. Every Catalog derives the Edition Line from it (Series, publisher, language and book size; see the amendments below). Inside a Catalog the Edition Line key is internal and may change when the Catalog fixes its data.

Every identifier above is also a valid atproto record key, so it is the key itself where the table says so.

## Record keys enforce "one per"

A Reading Status is keyed by its Work identifier, so a Work has exactly one: saving again replaces it, and no merge is needed when two devices write. No record means unread. A follow is keyed by its Series identifier, so switching Edition Line or dropping the Series changes the same record. A To Buy item is keyed by its ISBN, so an Edition is on the list once. Copies and Labels use TIDs: a reader can own two Copies of one Edition, and a renamed Label keeps its key.

## Computed, never stored

Owned-Unread, Missing Volumes, New and Upcoming Volumes, the automatic part of To Buy and Series counts (owned, read, missing, next) are computed on the device from these records and Catalog data. Storing them would duplicate state that goes wrong as soon as the Catalog or a record changes.

## Validation

The PDS stores Space records without validating them against our lexicons (spike 0002, section 4). Each record type therefore has one module in `src/lib/library/` that checks every record against its lexicon with `@atproto/lexicon`, and checks identifiers, before it writes. When it lists records, it skips those that do not match the lexicon (another app, an older shape).

`status` fields use `knownValues`, not `enum`, so that a value can be added later without making old records or old clients invalid. The app writes only the values listed here. A client that reads an unknown value treats it like a missing record.

_Amendment 2026-12-22 (ATO-201, Reading Status *paused*)_: an unknown value of `app.atomes.readingStatus` shows as *reading*, with the days of the record, not as a missing record: a newer app wrote it, so the reader has started the Work. The app does not rewrite the record until the reader picks another status (`knownStatus`, `src/lib/library/statuses.ts`). Other `status` fields keep the rule above.

## Changing a lexicon

Lexicons are published by the owner (`scripts/publish-lexicons.ts`), so changes must stay backward compatible: add optional fields only, never remove or rename a field, never make an optional field required. Adding a collection to the Library Space widens access at the next token refresh, without a new consent screen (spike 0002, section 6): treat it as a deliberate decision.

## Considered Options

- Store the Edition Line in the follow record: rejected. No source identifies Edition Lines; the grouping is ours and will be fixed over time, which must not need a change in readers' repos (ADR 0004).
- Store the Reading Status on the Copy: rejected. It belongs to the Work and can exist without a Copy (glossary: Reading Status).
- One record per Work for Labels (a Work's Label list): rejected. Renaming or deleting a Label would rewrite every Work that carries it.
- Store Missing Volumes on To Buy: rejected, see "Computed, never stored".
- TID keys for Reading Status, with a lookup by Work: rejected. Two devices could each create one and the app would need to merge them.

## Amendment 2026-11-05: Edition Line without format

This ADR first said the Edition Line is derived from publisher, language and format. Catalog v0 (CORE-27) derives it from **Series, publisher and language** only. The sources give no format: BnF and SUDOC give the book size in cm (UNIMARC 215 `$d`), and it changes inside one Edition Line (One Piece, Glénat: Volume 56 is "18 x 12 cm", Volume 112 is "19 cm"). With the size in the key, one Edition Line split in two.

- Consequence: two Edition Lines of one Series with the same publisher and language (for example a standard and a deluxe edition) are grouped as one until the Catalog can tell them apart. The reader's records do not change when that is fixed, because the Edition Line key is internal (see Identifiers).
- Follow-up: tell such Edition Lines apart from their own Series record when they have one (BnF 461 `$0`) or from title words ("Perfect Edition", "Deluxe"), once recorded answers for such a Series exist.
- Using the size in cm: rejected, see above. Replaced by the 2026-11-12 amendment: only a difference of 2 cm or more splits a line, so 1 cm of drift does not.


## Amendment 2026-11-06: the Catalog fills an Edition Line from BnF

Series Onboarding (CORE-31) needs every Volume of an Edition Line, but a Catalog knew only the ISBNs readers had looked up (One Piece: 1 of 113). When the Volumes of an Edition Line are asked for, the Catalog now searches BnF by Series title and publisher (`bib.title all … and bib.publisher all …`, 50 records per page, at most 500), at most once a week per Edition Line, and asks Inventaire for the Works of the new ISBNs, 50 per request.

- An Edition counts when it has a Volume number, the Series title, the publisher and the language of the line, and the BnF Series record (461 `$0`) of the line, or none (limited to omnibus Editions by the 2026-11-12 amendment). One Edition per Volume number: one the Catalog has already, else the latest printing. Measured on 2026-11-06: One Piece, Glénat: 112 of 113 Volumes (BnF gives no Volume number for 13) in 7.5 s; Spy x Family, Kurokawa: 16 of 16.
- Like a lookup, nothing is stored when a source fails, so a listed Volume gets the Work identifier a lookup would give it. `/volumes` needs no sign-in, so calls at the same time for one Edition Line share one fill, and after a failed fill the sources are not asked again for an hour (5 minutes since the amendment 2026-11-27).
- Only a Series title and a publisher leave the server, never an ISBN a reader asked about, and they say nothing about who asked (ADR 0001).
- Rejected: a full lookup (four sources) per Volume, about 4 minutes for One Piece at one request per second per host; Inventaire's Series to Works links, 37 Works for One Piece.

## Amendment 2026-11-09: Loans, the end of a Copy, storage and Catalog access

**Loans replace Lent To.** `copy.lentTo` keeps only the current borrower, so each loan erases the last one. A sixth record type, `app.atomes.loan`, keyed by TID, holds one Loan: the Copy's record key, who has it (at most 64 graphemes), the date it was lent and, once it is back, the date it was returned. A Loan with no return date is open. `lentTo` is removed from `app.atomes.copy`. This breaks "add optional fields only" once, on purpose: no real record exists yet (real records start with ADR 0012), and no other app reads the lexicon. After the first real record the rule applies again. Loans hold names of people who are not readers, so the export and delete of ADR 0012 include them.

- Rejected: keep `lentTo` and add Loans, which would give two sources of truth for who has a Copy.

**The end of a Copy (later).** When the reader no longer has a Copy (sold, given, lost, never returned), the Copy is kept with an optional end date and reason, added as optional fields when a screen needs them. The Reading Status of its Works is unchanged, so the reader still sees what they read. From then on a Work is owned when it has a Copy with no end date. This one rule decides Owned-Unread, Missing Volumes, Shelf Check and Series counts, so it lives in one function.

**Storage.** Until Spaces is released these records are stored by the instance (ADR 0012), which also validates them against the lexicons. The device check above stays.

**Catalog access.** ISBN lookups stay open to anyone, with a limit per IP address. An Edition Line fill starts only for a signed-in reader (ADR 0013); for anyone else `/volumes` answers with what the Catalog already has. A fill is the costly call (up to 500 BnF records), and a stranger who triggers many of them gets the instance banned by the sources, not themselves.

## Amendment 2026-11-11: same_as links of a Series (CORE-42)

A Series used to keep the first identifier it got. When One Piece 112 (no Series link in any source) was looked up before 56, the Series got an `atomes:` identifier, and 56's `wd:Q673` and BnF Series record were lost. Decisions of the owner, 2026-11-11:

- **The Catalog answers with the best identifier it knows**, in the order of "Identifiers" above, and `series.sameAs` lists the others. When a shared identifier arrives for a Series found by its BnF Series record or its title, and that Series has only a minted identifier, the shared one becomes its main identifier and the minted one a `same_as` link. A Series with another shared identifier (`wd:Q1` and `wd:Q2`) is another Series, even with the same title. When a shared identifier and a title find two Series, they become one.
- **Reader records are never rewritten.** Reader code compares a record with a Series through `isSeries(series, id)` (`src/lib/library/ids.ts`), which accepts the main identifier and every `sameAs` one. A follow saved under an older identifier keeps it as its record key when the reader switches Edition Line or drops the Series. New follows get the best identifier.
- **Title.** When the Catalog knows a shared identifier, the Series title is that source's label (Inventaire, Wikidata). Every older title key still finds the Series. A typo with no shared identifier (SUDOC's "Aterix" for Asterix and the White Iris) is linked by the owner: `bun scripts/link-series.ts <id> <id>` on the Catalog file. The Series with the best identifier keeps it and its title. No fuzzy title match: it would join two different Series. Title keys ignore spaces since the 2026-11-12 amendment on title spellings; that match is still exact.
- **No Series endpoint.** The Catalog resolves an identifier internally (`series(id)`), and each Edition answer carries `sameAs`.
- **Storage.** A Series is an internal number. `series_link` holds every identifier of a Series, `series_title` every title key; Editions and the Edition Line key point at the number, so a link changes no Edition. The Catalog file holds minted identifiers that reader records use, so it is not a cache: its schema changes through numbered steps in `src/lib/catalog/migrations.ts` (`pragma user_version`), and a step is never edited once it has run.
- Rejected: keep the first identifier forever. It needs no reader change, but new records would keep identifiers that only one instance knows, and another Catalog could not resolve them.

## Amendment 2026-11-11: a reader picks the Series of an ISBN no source knows

A shelf check of 10 real ISBNs (PR #15) found 4 that no source knows, though BnF knows other books of the same Series or Work (Kaamelott 1 to 9, Casterman, but not 10). For such an ISBN, a signed-in reader can now search BnF by the title they typed and an optional publisher (`GET /api/catalog/search`, one page of 50 records), and pick an Edition Line and a Volume, or a book (`PUT /api/catalog/editions/{isbn}`).

- The Catalog keeps the pick as an Edition with the source `reader`: the Series, publisher and language of the picked Edition Line, the reader's Volume and title, the Work `isbn:<isbn>`, no cover. It never mixes reader data with source data. The pick joins the Edition Line (Kaamelott 1 to 10). It stores no DID or other reader data.
- A picked book gives its Work only when the sources share it (`wd:`, `inv:`, `ol:`); an `isbn:` Work belongs to the other Edition, so the reader types the book instead.
- The pick serves every reader of the instance. A later pick replaces it. The sources are asked about the ISBN again once a day, as for an unknown ISBN; when one knows it, its Edition replaces the pick whole.
- Only a signed-in reader may search or pick: both cost source calls, and a pick writes data every reader sees.
- What leaves the server: the title and publisher the reader typed, never the ISBN. They say nothing about who asked (ADR 0001).

## Amendment 2026-11-12: book size splits an Edition Line; the BnF Series record counts for omnibus Editions only

The owner's first real test found two faults in the Edition Line fill.

- **One Piece, Glénat, looked up from Volume 1 first: the fill kept 5 of 113 Volumes.** Volume 1 names BnF Series record 43702987, and Volume 56 (and most likely most of the run) names 38888890. The fill dropped every Edition with another 461 `$0` than the line's, so the result depended on the Volume a reader looked up first (112 of 113 when the first lookup was Volume 112 or 56).
- **Dragon Ball, Glénat: two Edition Lines became one.** Volume 1 is 18 cm (SUDOC). The fill added Volumes 2 to 34 at 21 cm (BnF), most likely the Perfect Edition (not checked against a source). Series Onboarding saved ISBNs of the 21 cm line for a reader of the 18 cm line.

Decisions of the owner, 2026-11-12:

- **Book size is part of the Edition Line.** An Edition whose height differs by 2 cm or more from the anchor's is in another Edition Line. A difference of 1 cm is drift inside one line (One Piece: 18 and 19 cm). An Edition with no size stays in the line. How the key holds the size is decided in code, with tests on recorded answers.
- **The BnF Series record counts for omnibus Editions only.** An omnibus Edition (several Volumes in one Copy, CORE-41) with another 461 `$0` than the line's is in another Edition Line (Dragon Ball Super, 45439866 and 45286066). An Edition of one Volume no longer needs the line's 461 `$0`.
- **Every Edition Line is filled again once** after the change: a migration step clears the record of past fills.
- **Reader records do not change**, because the Edition Line key is internal (see Identifiers). Copies already saved with an ISBN of the wrong line stay until the reader removes them.
- Rejected: the BnF Series record as the line key. One Piece has two Series records for one line.
- Rejected: title words ("Perfect Edition", "Deluxe"). No recorded answer shows them yet, and each publisher words them differently. The size is in most BnF and SUDOC records (215 `$d`).

How the Catalog does it (CORE-58, checked against the answers recorded on 2026-11-12):

- The Edition Line key ends with the line's book size: the size of the first Edition in it. An Edition joins the line nearest its size, within 1 cm; an Edition with no size joins the line with the most Editions. A chosen Volume (CORE-40) joins its anchor's line.
- The BnF Series record counts when the anchor or the listed Edition is an omnibus, so single Volumes stay out of an omnibus line (Dragon Ball Super) as omnibus Editions stay out of a single-Volume line.
- The line's record is the one most listed Editions of the anchor's kind name (One Piece: 38888890), whatever Volume was looked up first. When two Editions give one Volume number, the one in that record wins, else the latest printing: the One Piece "500 quiz book" (18 cm) and arc box sets (19 cm) have their own records and the same Volume numbers as the run.
- Recorded and not solved here: BnF files the 18 cm Dragon Ball Volumes as "Dragon Ball", and SUDOC calls Volume 1 "Dragonball", so the 18 cm line fills with Volume 1 only (solved by the amendment on title spellings below). One Piece 1 and 56 name two Wikidata Series (`wd:Q28667972`, `wd:Q673`).

## Amendment 2026-11-12: two spellings of one Series title (CORE-70)

The 18 cm Dragon Ball line still filled with Volume 1 only. SUDOC is the only source that gives Volume 1 (9782723434621) a Series, and calls it "Dragonball". BnF files the 18 cm Volumes as "Dragon Ball". The Catalog compared title keys with their spaces, so the two spellings were two Series, and the fill searched BnF by "Dragonball" only. That search finds the 21 cm Volumes, and BnF's Series records of the 18 cm lines (34338439, 38839216, 39250101): no ISBN, title "Dragon Ball", variant "Dragonball".

Decisions of the owner, 2026-11-12:

- **A Series title key has no spaces.** "Dragonball" = "Dragon Ball" = "Dragon Ball.". This is not a fuzzy match: every letter and digit must still be equal, in order, so "Dragon Ball Z", "Dragon Ball Super" and "Dragon Ball SD" stay other Series. The Catalog uses this key to store a Series title, to find a Series by title, and in the fill's title check. A migration step rewrites the stored keys and fills every Edition Line again. Two Series that now share a key stay two: the owner links them with `bun scripts/link-series.ts`.
- **The fill learns the other spelling from BnF's own answer.** In the first answer, the title (200 `$a`) of every record, with an ISBN or not, that differs from the Series title only by spaces is searched once more, with the same publisher. There is no further round. A fill that finds no other spelling asks BnF exactly as before.
- Rejected: compare keys without spaces only. The search stays "Dragonball", and BnF gives no 18 cm Volume.
- Rejected: search BnF with every title the Series has. The Catalog knows no "Dragon Ball" spelling for this Series: the Inventaire Work of Volume 1 has no Series, and Open Library knows nothing.
- Rejected: an Inventaire or Wikidata title search for a shared label. It is a new source call and a fuzzy search, which can pick the wrong Series.

Checked against the answers recorded on 2026-11-12: from Volume 1, the 18 cm line has Volumes 1 to 23 and 27 to 42, all Glénat 18 cm (BnF lists no Volume 24 to 26). The 21 cm line gains Volume 21, which BnF files as "Dragon Ball perfect edition". Volume 42, looked up alone ("Dragon Ball."), joins the Series of Volume 1.

Recorded and not solved here: BnF finds no record by ISBN for some 18 cm Volumes that its search lists with that ISBN (9782723434560, 9782723448437).

## Amendment 2026-11-13: one publisher under two names

Naruto (Kana, 18 cm) looked up from Volume 1 (9782871294146) gave Volumes 1 to 22, but the run has 72. BnF and SUDOC name the publisher of Volumes 1 to 22 (2002 to 2006) "Dargaud Bénélux-Kana", and of Volumes 23 to 72 "Kana", all in one BnF Series record (38914962). The fill searched BnF with `bib.publisher all "Dargaud Bénélux-Kana"` and kept only that exact name, and a lookup of a "Kana" Volume made a second Edition Line.

- **One publisher, two names.** Two publisher names are the same publisher when every word of the shorter name is in the longer one ("Kana" and "Dargaud Bénélux-Kana", "Pika" and "Pika édition"). Words of two letters or fewer and "édition(s)" do not count. The fill's publisher check, the placement of a looked-up Edition, and the fill's check before it stores an Edition use this rule. The Edition Line key keeps the name of the first Edition in the line.
- **The fill searches by each word of a name of several words.** `bib.publisher any "dargaud benelux kana"`: 187 records, 4 pages. A name of one word is searched as before, so the BnF search URLs of every other fill stay the same.
- **Every Edition Line fills again once** (migration step), so lines cut by a rename get their missing Volumes.
- Rejected: search BnF by the line's Series record (461 `$0`). The BnF SRU has no index on it (`bib.anywhere all "38914962"` finds the Series record only).
- Rejected: search by title only, with no publisher. Naruto gives 216 records, One Piece more than the 500 the fill reads.

Checked against the answers recorded on 2026-11-13: from Volume 1, the line has Volumes 1 to 72 but 20. BnF has no record of Volume 20 in this line (only the Hachette jeunesse Volume 20, another publisher), so the onboarding tile 20 says "Not in the Catalog" until the reader scans it. BnF also finds no record by ISBN for Volume 1, which its search lists with that ISBN (as in the amendment above).

## Amendment 2026-11-14: one Work per Volume, and two editions of one publisher (Dragon Ball)

On production, the owner added Dragon Ball 1 (Glénat, 18 cm). Some Volumes then showed as owned that the owner does not have, and the Volumes of two French editions were in one Edition Line. Two causes, both checked on 2026-11-14:

- **Inventaire gives one Work to 19 Volumes.** It links Volumes 2 to 5, 7 to 15, 20 to 23, 27 and 36 of the 1993 edition to one Work (`inv:91e782c2fc0f67739836a22c452f3623`). A Volume is owned when a Copy has its Work (`src/lib/library/model.ts`), and a Reading Status belongs to the Work, so one Copy marks 19 Volumes owned and one Reading Status changes 19 Volumes.
- **One BnF Series record holds two editions.** Record 34338439 lists the 1993 edition (Volumes 1 to 42, 1993 to 2000) and later printings of Volumes 8 to 11, 41 and 42 (2005 to 2008). Records 38839216 (2001 to 2004) and 39250101 (2003 to 2008) are two more editions. All are Glénat, French, 18 cm, so they have one Edition Line key, and for each Volume number the fill keeps the latest printing.

Decisions of the owner, 2026-11-14:

- **One Work per Volume number.** When a source gives one Work to Editions of different Volume numbers in one Series, the Catalog does not keep that Work for them: each of those Editions gets the Work `isbn:<isbn>`, as for an ISBN with no shared Work. Editions of one Volume number (reprints, other Edition Lines) still share a Work, and an omnibus keeps one Work per Volume it covers. A migration step applies the rule to the stored Editions.
- **Repair of reader records, once.** A Reading Status names the Edition read (`isbn`), so a status on a dropped Work moves to `isbn:<isbn>` of that Edition, and a Copy's dropped Work becomes `isbn:<isbn>` of the Copy. A Label that names a dropped Work is listed, not guessed. This is the only exception to "reader records are never rewritten" (amendment 2026-11-11): a one-off script, `--dry-run` first, run by the owner after a backup of the Library and the Catalog. Shared records follow at the next share sync.
- **Overlapping BnF Series records are separate Edition Lines.** Inside one Edition Line key, the fill groups BnF Series records: a record joins the first group (largest first) with which it shares at most one Volume number, else it starts a new group. Each group is an Edition Line; the key gets the id of the group's largest record. Editions with no BnF Series record join the first group. One Piece keeps one line: records 43702987 (Volume 1, 2013) and 46917823 (Volumes 98 to 100) share at most one Volume number with 38888890. Dragon Ball 18 cm gets three lines.
- **Two printings of one Volume in one record: keep the one nearest the record's median year,** not the latest. In 34338439 this keeps the 1994 to 1996 printings of Volumes 8 to 11.
- **The app names each Edition Line** "publisher · first year–last year" of its Editions (Glénat · 1993–2000) on the Series page, in the Volume sheet and in Series Onboarding.
- **What the rules miss, the reader corrects** (ADR 0017): Dragon Ball 41 has only a 2008 printing in 34338439, so it stays in the 1993 line until a reader moves it.
- Rejected: the BnF Series record in the Edition Line key. 34338439 itself holds both editions, and One Piece Volume 1 and 98 to 100 sit in records of their own (amendment 2026-11-12).
- Rejected: title words ("Perfect", "pastel"), a gap in years, ISBN-10 against ISBN-13. The three Dragon Ball records use the same title forms, One Piece 38888890 mixes 2000 and 2013 printings of one line, and every line before 2007 has ISBN-10 only.
- The threshold of two shared Volume numbers is a guess from three Series. A real reissue that BnF files in a record of its own can become a line of its own; the reader moves its Volumes back with a Series Correction.

## Amendment 2026-11-18: reading days and the day a Copy was got (ADR 0019)

Statistics (ADR 0019) count reads and Copies by day, and the records held no reliable day. Decisions of the owner, grilling of 2026-11-18:

- **`startedAt` on `app.atomes.readingStatus`.** A new optional datetime, next to `finishedAt`, as "Changing a lexicon" allows. Both hold a calendar day, `YYYY-MM-DDT00:00:00.000Z`, the form the Book page writes for `finishedAt`. The owner publishes the changed lexicon.
- **The app sets the days of a dated change.** A change of one Work's Reading Status (Book page, Volume sheet, "Add and mark as read" in Shelf Check) is dated: *reading* sets `startedAt` to today unless one exists; *read* sets `finishedAt` to today and keeps `startedAt`; *paused* and *abandoned* keep `startedAt` and set no `finishedAt`; *unread* removes both, with Undo in the toast. The reader corrects both on the Book page. Until now a change of status removed `finishedAt`.
- **A change by Bulk select or Series Onboarding is not dated.** It sets no day and keeps a day that exists.
- **`acquiredAt` on `app.atomes.copy` gets its rules.** Quick Add of one Copy and "I bought it" (To Buy, and one Volume in the Volume sheet of the Series page) write today; the Book page lets the reader correct it. Series Onboarding writes none. The field does not change.
- **No backfill.** `updatedAt` and `createdAt` are the time of a tap; no script copies them into `startedAt`, `finishedAt` or `acquiredAt`.
- **Sharing.** A reader who shares Reading Statuses publishes `startedAt` with them, as `finishedAt` today. No new collection, so no new OAuth scope and no new sign-in.

## Amendment 2026-11-21: the server runs the repair of shared Works, and opens its data files at the first health check

On production, the owner ran `scripts/repair-shared-works.ts --dry-run` after the deploy, and it stopped: `catalog.sqlite` had not run the one-Work-per-Volume step. The server opened each SQLite file, and ran its migration steps, only at the first request that needed it: the Catalog at the first Catalog request. The health check opened no file, so a migration step that fails would also have passed it.

Decisions of the owner, 2026-11-21:

- **The first health check after a start opens `library.sqlite`, `auth.sqlite` and `catalog.sqlite`,** so every migration step runs before readers need it. It answers 503 when a file cannot open or a step fails, and tries again at its next call. Docker and Coolify call it about 30 s after the start.
- **Then the server runs the repair of shared Works** (amendment 2026-11-14) itself, after each start, in place of the owner with a script. The repair writes nothing when nothing is left to change, so it needs no "done" mark and no new migration step. It also repairs records on a Work the Catalog drops later. A failed repair is logged; the server still serves readers, and the repair runs again at the next start.
- The log names the Account and the counts, and the record keys of the Labels to check, never a Label name. `scripts/repair-shared-works.ts --dry-run` stays, to show the names.
- The safety net is the hourly backup of production (`docs/backups.md`), no longer a backup taken by the owner just before the repair.
- Rejected: a separate migration command in the Docker `CMD`. Node cannot load the Catalog modules from `src/` with type stripping alone, so it would need its own bundle, as `dist/backup.mjs` has.
- Rejected: opening the files when the server module loads. The Astro Node adapter has no server-start hook, and the middleware can load lazily.

## Amendment 2026-11-23: Search by title or author (ADR 0021)

ADR 0021 adds Search: a signed-in reader finds a Work, a Series or an Author by title or author words, then picks one of its Editions.

- What leaves the server now also includes the words of a Search, sent to Inventaire and BnF. They say nothing about who asked (ADR 0001), and no ISBN of the Library leaves with them.
- The pick runs the normal lookup of its ISBN and adds a To Buy record or a Copy. Search adds no record type and changes no lexicon. An Edition with no ISBN cannot be picked.
- The answers of Search stay 24 hours in a cache table of `catalog.sqlite`. It is a cache, not Catalog data: it holds no identifier that a reader record uses.

## Amendment 2026-11-27: a fill links two Series of one Edition Line

On production, the owner scanned One Piece Volume 1 (Glénat) after Volume 56, and Series Onboarding found no other Volume. Inventaire gives Volume 56 the Series `wd:Q673` and Volume 1 `wd:Q28667972`: two shared identifiers, so the Catalog kept two Series (amendment 2026-11-11). The fill of the line of Volume 1 put the Volumes BnF lists in the Series of Volume 56, through its BnF Series record. They were then not in the line's Series, so the fill wrote none of them, and it marked the line filled for a week with no log line.

- **A fill links the Series of one Edition Line.** When BnF lists, in the anchor's Edition Line (same Series title, publisher, language and book size), a Volume under the BnF Series record of another Series with the same title, the two Series become one, as `scripts/link-series.ts` does: the best identifier stays the main one and the other is a `same_as` link. Two Series with different shared identifiers stay apart in every other case.
- **A fill that leaves out an Edition says so in the log:** `Catalog fill of <line> left out <n> of <m> Editions`.
- **A failed fill says so.** The `/volumes` answer has `fillFailed` when a book source failed for the line; Series Onboarding then offers "Try again". After a failed fill, the sources rest for 5 minutes, not an hour.

## Amendment 2026-11-29: a story in several tomes is not a Volume number (CORE-205)

On production, the owner scanned Les chefs-d'oeuvre de Lovecraft (Ki-oon), a Series of stories, some in several tomes. The books print no Series number. BnF links each to the Series (461) with no `$v`, and numbers the tomes of the story in 200 `$h` ("Le cauchemar d'Innsmouth", "Tome 1"). SUDOC sometimes has no 461 and the same 200 `$h`. The Catalog read these numbers as Volumes of the Series, and BnF and SUDOC come before Inventaire, so three stories held Volume 1 and three held Volume 2. Inventaire numbers the Series 1 to 14, one book each.

- **200 `$h` is a Volume of the 461 Series only when 200 `$a` is that Series' title** (the same for a title ending in "- Tome n"). A record with no 461 keeps the rule above: its 200 `$h` is a Volume of the Series named in 200 `$a`. When the 461 has no `$v`, the story and its tome name the Volume ("Le cauchemar d'Innsmouth, Tome 1"), unless 200 `$i` does.
- **A source's Volume counts only when that source names the Series of the Edition**, or the best source's Series. Else the next source's Volume wins, or the Edition has none.
- **Series Onboarding shows the book titles when the Series names its Volumes**: no Volume of the line is titled by the Series (a title that starts with the Series title, "Spy × Family, Tome 2", is titled by it).
- **The Editions stored before keep their numbers until their next fetch** (30 days). No migration step: a stored Edition does not keep its source record, and a rule on titles also hits Volumes that BnF titles by their own name (Dragon Ball). The owner clears the numbers of the Series once, by its BnF Series record.

## Amendment 2026-12-02: the 1993 edition and the Original edition of Dragon Ball

On production, the owner scanned a Dragon Ball collection that mixes two Glénat editions, 18 cm: the 1993 edition (BnF Series record 34338439) and the Original edition (2003, translated by Fédoua Lamodière/Thalal), which completes it where the 1993 edition is no longer sold. Series Onboarding from Volume 1 offered Volumes 1 to 7 only; Original Volumes 6, 8 and 9 joined the 1993 line, and pushed out its own Volumes 8 and 9; the Series page then showed 7 Volumes. Three causes, checked on 2026-12-02 against the sources:

- **BnF now gives two records to the ISBN of Volume 1** (2-87695-205-X; none on 2026-11-15): Dragon Ball 1 "Sangoku" (ca 182 p., 34338439) and a 90-page Comics USA album, "Le nuage supersonique" (34338597). The Catalog took the first: the album, publisher "Comics USA". The line of Volume 1 then held the Comics-USA printings only.
- **One edition under a joint imprint.** BnF names the 1994 printings of Volumes 5 to 7 "Grenoble : Comics-USA : Glénat" (two 210 `$c`), the others "Glénat"; the Catalog read the first name only, so 34338439 was two Edition Lines.
- **Editions with no BnF Series record joined the first group** (amendment 2026-11-14). BnF has no record of the Original single Volumes (only of its two-Volume box sets, 39250101); SUDOC has. So Original 1, 6, 8 and 9 went into the 1993 line, and "one the Catalog has already wins" left out the 1993 Volumes of the same numbers. Original Volume 1 (9782723434621) is the "Dragon Ball 1, known to SUDOC only" of the amendment 2026-11-12.

Decisions of the owner, 2026-12-02:

- **Of two records of one ISBN, the one with the most pages counts**, at a lookup and in a fill (one listing per ISBN). The first on a tie.
- **A joint imprint names each publisher of its first 214 or 210 field** ("Comics-USA / Glénat"). By the rule of the amendment 2026-11-13 it is either publisher, so its Editions are in the line of either name. Another field is not a publisher (a printer, "Impr. Pollina").
- **An Edition with no BnF Series record joins the first group only when it fits it**: the group has no Edition of its Volume number, and it came out at most 2 years after the earliest Volume of the group with a higher number (printings blur the years). Else it goes to the line of its key with no record. With no year, the Volume number decides. This holds when a lookup places it and when a fill moves it; an Edition BnF lists with no record keeps the old rule, and a fill leaves it out when the line has its Volume. One Piece 112 and Spy × Family 16 (no record, the next Volume) still join their line.
- **A migration step fetches again, at their next lookup, the Editions of every Series of several Edition Lines**, and **fills every Edition Line again**, so the Editions the old rules misplaced move. Not every Edition: a Library page looks up all its ISBNs at once, and the sources answer one request a second.
- Rejected: one line per BnF Series record across publisher names. The joint imprint gives the same result with the rule that exists, and a fill from a Comics-USA printing searches both names.
- Rejected: the Inventaire title to pick among records of one ISBN ("Sangoku"). It needs Inventaire's answer before BnF's is read, and a fill does not have it.
- Not changed here: a Copy of another Edition Line does not fill a Volume of the line the reader follows. The Original Volumes 6, 8 and 9 show as missing in the 1993 line; a separate ticket decides whether they count.

## Amendment 2026-12-02 (2): a Volume from another edition (CORE-227)

The owner collects Dragon Ball (Glénat) in the 1993 edition. The shops no longer sell its Volumes 6, 8 and 9, so the owner has them in the Original edition (2003). Since the amendment above, these Copies are in their own Edition Line. Volume 6 still counts as owned: both Editions share an Inventaire Work. Volumes 8 and 9 have their own `isbn:` Works, because BnF has no record of the Original single Volumes. So the Series page of the 1993 line showed Volumes 8 and 9 as missing, and To Buy listed them.

Decisions of the owner, 2026-12-02:

- **The reader confirms.** A Copy counts as a Volume of the followed line only when the reader says so. The app never decides from the data.
- **Scope:** the same Series, the same Volume number, and a single-Volume Edition (no omnibus, no box set), from any other Edition Line or from none.
- **A counted Volume is owned** for the followed line: it is not a Missing Volume, it is not on To Buy, it is not a New Volume, and it counts in "n owned" (Series page, Series Onboarding, Shelf Check, To Buy). Statistics do not change.
- **Display:** the spine and the Volume sheet show the Edition of the counted Copy (its cover) and the name of its Edition Line ("Glénat · 2003–2004"). The read state of the Volume comes from the Work of that Copy. The two Works keep their own Reading Status. The line's own Edition stays the one for "I bought it" and To Buy when the count goes.
- **Storage:** a new optional field `otherEditions` on `app.atomes.follow`: a list of ISBN-13s, at most 500. At most one per Volume number: a new choice for a number replaces the old one. The field is optional, so the change is backward compatible; the owner publishes the changed lexicon. The device checks each ISBN before it saves the record.
- **No clean-up:** the rule checks on each display that the reader still has a Copy of that ISBN. A deleted Copy leaves its Volume empty again.
- **Where the app asks:** after Quick Add of a Copy of a Followed Series from another Edition Line, when the reader owns no printing of that Volume in the followed line: "Count it as Volume 8 of Glénat · 1993–2008?" (Yes, No). No stores nothing. On the Series page, the Volume sheet of a Volume not owned has "I have it in another edition": it lists the reader's Copies of that number in the other Edition Lines of the Series.
- **Undo:** the Volume sheet of a counted Volume has "Do not count it", with Undo in its toast.
- **A shared Work shows the same way:** a Copy that owns a Volume of the line through its Work (Volume 6) shows its own Edition and line, with no question.
- **Shelf Check** of the line's Edition (1993 Volume 8) answers "You have it in another edition (Glénat · 2003–2004)", with no To Buy suggestion.
- **A switch of Edition Line keeps the list** on the follow record. The rule runs on each display, so a number the new line does not have fills nothing.
- **Sharing:** a Shared follow record goes to the PDS without `otherEditions`. These are ISBNs of Copies, and a Copy is never Shared.
- Rejected: an automatic rule by Volume number. The box-set line (BnF 39250101) and the Perfect Edition number their Volumes in other ways, so the same number is not the same book.
- Rejected: one Work per Series, Volume number and book size in the Catalog. It has the same problem, and it would change the data of every reader for the choice of one.
- Rejected: a flag on the Copy record. A Copy does not know its Series or the line the reader follows; the follow record does.

## Amendment 2026-12-22: `earlierReads` on the Reading Status (ATO-235)

`app.atomes.readingStatus` gets one optional field, `earlierReads`: a list of at most 100 `#read` objects, each with an optional `startedAt` and `finishedAt` (datetime, a calendar day as for the current read). It holds the Earlier Reads of the Work (ADR 0019, amendment 2026-12-22). The change is backward compatible: a record with no list is valid, and an older app that does not know the field keeps the record as it is. The owner publishes the changed lexicon (`scripts/publish-lexicons.ts`).

## Amendment 2026-12-22: the Reading Goal of a year (ATO-200)

Statistics (ADR 0019) show a reader's count of books read in a year against a goal they set. Decisions of the owner (ATO-200 triage):

- **A new record type, `app.atomes.goal`**, keyed by the year (`"2026"`): one goal per year, so saving again replaces it and two devices need no merge. It holds `year` (the same number as its key), `books` (a whole number from 1 to 5,000), `createdAt` and `updatedAt`. Clearing the goal deletes the record. A record whose key is not its year is no goal.
- **A Library record, never Shared.** Like Labels and Loans, it is never written to the PDS and is never in `publishedCollections`: no new OAuth scope, no new sign-in. It is saved on the device first (works offline), syncs through the server, which validates it against its lexicon for the signed-in Account only, and is in the export and the delete of ADR 0012.
- **Import (ADR 0022):** the same year in both keeps the newer record, by `updatedAt`, as for every record keyed by its meaning.
- **A goal in books only.** A goal in pages is out of scope.
- The owner publishes the new lexicon (`scripts/publish-lexicons.ts`).

## Amendment 2026-12-22: `rating` on the Reading Status (ATO-234)

`app.atomes.readingStatus` gets one optional field, `rating`: an integer from 1 to 10, the Rating of the Work as 5 stars with halves (1 is half a star, 10 is 5 stars). Absent means no Rating; there is no 0. There is no new collection: one Rating per Work, kept through every read, as the Earlier Reads are. Rating a Work with no Reading Status makes an *unread* one. The server checks the value against the lexicon, and code that reads a record ignores a value out of range. The change is backward compatible: an older app that does not know the field keeps the record as it is, and its own writes of the Reading Status drop the Rating (it rebuilds the record field by field). The owner publishes the changed lexicon (`scripts/publish-lexicons.ts`).

## Amendment 2026-12-22 (3): the reader moves a typed book to its Catalog Work (ATO-35)

A typed book has the Work `isbn:<isbn>`. When the Catalog later knows its ISBN with another Work, the reader records still name `isbn:<isbn>`, so the book shows apart from its Series, and Shelf Check and the Profile see two Works.

Decisions of the owner, 2026-12-22:

- **The reader starts the move, for one book.** The Book page of an `isbn:` Work whose ISBN the Catalog now answers with another Work shows "The Catalog knows this book now" and the button "Use the Catalog details". The app never moves a book on its own. This is the second exception to "reader records are never rewritten" (the first is the one-off repair of 2026-11-14), and the only one a reader starts. The Library has a chip that lists these books; Home shows nothing. An ISBN the Catalog itself gives the Work `isbn:<isbn>` (amendment 2026-11-14) shows no notice.
- **What changes:** in each Copy, the entry `isbn:<isbn>` of `works` becomes the Catalog Work (no duplicate); the Copy keeps its rkey, so its Loans do not change. In each Label, the same. The Reading Status moves to the record of the Catalog Work: when both exist, the newer status stays, the reads join (Earlier Reads, ATO-235 amendment above), and the older one's Rating stays when the newer has none (ATO-234 amendment above). The old Reading Status is deleted last.
- **Order:** the Labels first (a Hidden Label hides the Works it names, so it names the Catalog Work before a record there can show; a Label write not yet on the server moves nothing), then the Catalog Work gets its data, and the delete comes last. A refused write (a stale record) stops the move before the delete; the next tap plans the move again and finishes it.
- **The typed details stay in the Copy.** After the move the Catalog gives the title, authors, Series and Volume; the typed details show only where the Catalog has no answer. On an `isbn:` Work the typed title wins; on a Catalog Work the Catalog title wins.
- **Hidden stays Hidden.** The Hidden mark of `isbn:<isbn>` moves to the Catalog Work before any record moves. When the device cannot reach the server for that, no record moves: the reader tries again online.
- **No device memory of a miss.** The Catalog server keeps a "not found" for a day, so a Library page that asks again for a typed ISBN within a day calls no source.

## Amendment 2026-12-22 (4): BnF covers (ATO-248)

Inventaire and Open Library have no cover for many recent French books. The BnF cover service (`openapi.bnf.fr/couverture/image/image/recupererImage`, in beta) has many of them. Reuse must name the source and the day the cover came.

- **Order of covers:** Inventaire, then the BnF, then Open Library. The Catalog composes the cover when it reads an Edition. A kept BnF cover never replaces an Inventaire cover. The BnF cover is about 400 px wide; the Open Library `-M` cover is about 180 px.
- **Asked apart, never in a reader's wait.** The server checks one Edition every 10 s, in the background (`checkBnfCover`, started at the first health check). It takes the newest Edition with no Inventaire cover that the BnF was not asked about yet, or that had no BnF cover 30 days ago. One loop covers ISBN lookups, refreshes, Edition Line fills, the nightly watch and the Editions the Catalog knew before. After a BnF fault (network, a status other than 404 or 500), it writes nothing and rests one hour.
- **Kept in `catalog.sqlite`** (table `bnf_cover`): the day of the check and, for a found cover, the picture shrunk on the server to WebP 400 px wide (about 40 KB). A 404 or 500 means no cover now: the Edition keeps its place holder until the next check, 30 days later. A found cover is never asked again, and a fault never removes it.
- **The browser never asks the BnF.** The cover path of the Atomes server serves the kept picture only; a request never makes the server ask the BnF.
- **Credit:** the Book page shows "Cover: BnF, <day>" for a BnF cover. The Legal notice names the BnF as a source of covers.

## Amendment 2026-12-22 (5): Private Notes (ATO-238)

The reader writes a plain text about a Work, "My note" on the Book page, that only they read. Decisions of the owner, 2026-12-22:

- **A new record type, `app.atomes.note`**, keyed by the Work, as the Reading Status is: one note per Work, so two devices write one record. It holds `work` (the same identifier as its key), `isbn` (an Edition of the Work, so the note can follow the Work when the Catalog drops it), `text`, `createdAt` and `updatedAt`. A record whose key is not its Work is no note. The text is not in the Reading Status: a Work with no Copy and no Reading Status can have a note.
- **Private notes only.** No public review; `community.lexicon.media.book.review` is not used.
- **A Library record, never Shared**, like the Reading Goal: never written to the PDS and never in `publishedCollections` (a test fails if it is), so no new OAuth scope. No Profile, Gift Check or share picture reads it. Saved on the device first, synced through the server, which checks it against its lexicon for the signed-in Account only; in the export and the delete of ADR 0012. An import of an Atomes export keeps the newer note, by `updatedAt` (ADR 0022).
- **Limits:** plain text with line breaks, at most 10,000 characters, counted as graphemes (`maxGraphemes` in the lexicon; `maxLength` of 400,000 UTF-8 bytes only stops a huge record). The app and the server count the same way. The app saves the text with no spaces around it; an empty text deletes the record. The app shows it as text, never as HTML. No formatting and no spoiler mark.
- **Two notes of one Work join.** When a note moves to a Work that has one (the repair of shared Works, amendment 2026-11-21; the move of a typed book, amendment (3)), the text there comes first, then an empty line, then the moving text, with the newer `updatedAt`. A text already at the end is not added again, so a move that stopped before its delete does not add it twice. When the two together are over 10,000 characters, nothing joins: the moving note stays under its old key, in the export, and the repair lists its record key (never its text) in its log.
- **An import from another app fills only an empty note** (ADR 0022, "Import from other apps"): it never changes a note with a text and never joins two.
- The owner publishes the new lexicon (`scripts/publish-lexicons.ts`).
