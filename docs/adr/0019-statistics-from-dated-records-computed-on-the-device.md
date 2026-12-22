# Statistics come from dated records, computed on the device

Status: accepted (2026-11-18). Amends ADR 0010. Built in milestone "M11 · Statistics". Research: spike 0004 (`docs/spikes/0004-reading-statistics-on-atproto.md`) and spike 0005 (`docs/spikes/0005-charts-and-share-pictures.md`).

A reader cannot see what they read and got over time. The Library answers "do I own it, did I read it" for one Work, not "how much did I read this year" or "do I buy more than I read". The records of today cannot answer: a Reading Status has an optional finish date that the reader types and that a change of status removes; its `updatedAt` is the time of the last tap, and Series Onboarding stamps it on Volumes read years before; no screen writes the date a Copy was got. Decision (grilling of 2026-11-18, Q1 to Q10 and R1 to R8): **a Statistics screen ("Statistiques") computes every number on the device from dated records, and the reader shares a picture that the device draws.**

## Decisions

**A Reading Status holds a start day and a finish day.** `app.atomes.readingStatus` gets an optional `startedAt` next to `finishedAt`. Both hold a calendar day, in the form the Book page writes today (`YYYY-MM-DDT00:00:00.000Z`). The app sets them when the reader changes the Reading Status of one Work (the Book page, the Volume sheet of the Series page, "Add and mark as read" in Shelf Check): *reading* sets the start day to today unless one exists; *read* sets the finish day to today and keeps the start day; *abandoned* keeps the start day and sets no finish day; *unread* removes both, and the toast offers Undo. The reader can correct both days on the Book page. A Work has one Reading Status (ADR 0010), so one read counts once, in the period of its finish day.

**A Copy holds the day the reader got it.** `app.atomes.copy.acquiredAt` exists in the lexicon, but no screen writes it. Quick Add of one Copy sets it to today, as does "I bought it" (To Buy, and one Volume in the Volume sheet of the Series page), and the reader can correct it on the Book page. "Added" in Statistics counts Copies by this day.

**A Reading Status set by Bulk select or by Series Onboarding sets no date.** These say "read before", not "read today": 50 Volumes marked read in Series Onboarding must not show as 50 reads this month. A change that sets no date keeps a day that exists. Series Onboarding sets no `acquiredAt` on the Copies it adds either. A read or a Copy with no date counts in the "All time" totals, never in a chart by time, and the screen says how many there are, with a link to them in the Library.

**No backfill.** The records of today keep no date, and `updatedAt` and `createdAt` are the time of a tap, not of a read or a purchase. A script that copied them into `finishedAt` or `acquiredAt` would put years of reading into the month of the import. The reader adds the days that matter by hand, from the Book page.

**Every number is computed on the device.** A pure module (`src/lib/library/stats.ts`) makes every number of the screen from the device copy of the Library and the Catalog facts the device holds, as Owned-Unread and Missing Volumes are (ADR 0010, "Computed, never stored"). The server stores no total and still reads inside no record (ADR 0012). The screen opens offline, and the screen and the picture use one object, so they cannot disagree (spike 0004, pitfall 2).

**The share is a picture that the device draws.** The reader opens Share, sees the picture (Story 1080 × 1920 or Square 1080 × 1080), and sends it with the share sheet of the phone or downloads it. The device draws it on a canvas, with text and rectangles only: no cover, no title of a Work, and a switch hides the names of the Series. The preview is the consent, so Works kept Private inside a Shared category need no rule of their own. Nothing is published and nothing goes to the server, so a reader with no AT Protocol Account shares the same picture. A picture drawn on the server (spike 0005, section C) needed a font the server renderer could not load or a new package, and a route that reads the Library.

## Rejected

**A record per read-through.** It would give re-reads and every past read its own dates, as BookHive's `previousReads` does (spike 0004). But a Work has one Reading Status, keyed by its Work (ADR 0010), and the app, the Library, Shelf Check and Series counts read that one record. A second record type would need a merge on every screen and a new collection in the Library Space. Re-reads are out of scope.

**A total on the server.** A table of totals, or a record of totals on the PDS, would duplicate what the records already say and go wrong as soon as a record changes (ADR 0010, "Computed, never stored"). The server would also have to read inside Private records, which ADR 0012 refuses. Two apps that write one total record can overwrite each other (spike 0004, pitfall 10).

**A public statistics page.** BookHive and Papertrail share a link to a public page with an Open Graph picture (spike 0004, section C), but they compute from public records. Atomes keeps the Library Private by default, and Copies and Loans are never Shared. A public page would publish totals of Private data, and small counts can reveal the Works behind them (spike 0004, pitfall 11).

**A Bluesky post from the app.** A post with a picture needs two more OAuth scopes (`repo:app.bsky.feed.post`, `blob:image/*`), and every reader who wants it signs in again (spike 0005, section E). It serves only readers with an AT Protocol Account, and a compose link carries text only. The share sheet reaches Bluesky and every other network with no new scope.

## Consequences

- ADR 0010 gets an amendment for `startedAt` and the rules of `acquiredAt`. The owner publishes the changed lexicon (`scripts/publish-lexicons.ts`).
- A reader who shares Reading Statuses publishes `startedAt` with them, as `finishedAt` today. No new collection, no new OAuth scope, no new sign-in.
- The export and Delete my account cover the new fields with no change.
- A removed Copy leaves no trace, so "added" counts the Copies the reader still has. The end of a Copy (ADR 0010, amendment 2026-11-09, "later") would correct it.
- Charts are HTML and CSS with no chart library (spike 0005, section A); their colours are in `docs/design/ui-direction.md`.
- "Pages read" counts the pages of the dated reads of the period, from the Catalog page count. An omnibus Copy's pages are split equally between its Works (`stats.ts`): reading every Volume of an omnibus counts the book once, and one Volume read counts its share.
- The share picture holds its colours as hex (`src/lib/library/picture-colours.ts`), the dark values of `theme.css`, on purpose: a canvas reads no CSS variable. `picture-colours.test.ts` fails when one differs from `theme.css`. This is the same exception as the Sign-in Code email (ADR 0018).

## Amendment 2026-11-27: "Already mine" after an add

A reader who fills a new Library scans books they have had for years. Quick Add dated each one today, so the year showed them as got (and, with "Add and mark as read", as read) this year. Decision of the owner, 2026-11-27: **the toast after an add in Shelf Check has an action, "Already mine" ("Déjà à moi")**. One tap saves the same add again with no day: the Copy loses `acquiredAt`, and the Reading Status the add set loses the days it set (a day the reader had set before stays). The book then counts in All time, not in a year, as a book of Series Onboarding does.

- The default stays "today": a book scanned in a shop is a book got today, and only the reader knows otherwise.
- The action is on the toast of every add from Shelf Check (I have it, Add and mark as read, Add another Copy, the typed form), not on a refused save. When Series Onboarding opens, there is no toast: the reader corrects that one Copy on its Book page.
- Rejected: a question before each add (one more tap on every scan), a setting for an import phase (a mode the reader must remember to leave), and no day on Quick Add (a real purchase would count nowhere in the year).

## Amendment 2026-11-30: choose before the add, clear a day, find the Copies of a month

A reader who forgot to tap "Already mine" before the toast went away had no way back: on iOS, a date field on the Book page cannot be emptied, so the Copy stayed in this year. Decision of the owner, 2026-11-30:

- **Got today or Already mine, before the add.** Over the adds of the Shelf Check result (I have it, Add and mark as read, Add another Copy) and of the typed form, two choices: *Got today* ("Obtenu aujourd'hui"), chosen at first, and *Already mine* ("Déjà à moi"). With Already mine, the add saves no day, as the toast action does. A book scanned in a shop still takes no extra tap; a book had for years takes one tap, before the add instead of after it. A new book starts again from Got today: there is no mode to leave. The toast action stays, only after an add with today's day. This reverses "a question before each add" of the amendment of 2026-11-27 in part: the choice is not a question that stops each add, and it has a default. It also covers the add that opens Series Onboarding, which shows no toast.
- **A clear button next to each day of the Book page** (Got on, Started on, Finished on). It empties the field and saves the record with no day.
- **Statistics lists the Copies added in the picked month**, under the columns by month, each with a link to its Book page, so the reader finds a wrong day and corrects it there. No list by year (All time): it can hold hundreds of Copies.

## Amendment 2026-12-22: Earlier Reads (ATO-235)

A reader who reads a book again lost the days of the read before. Decision of the owner, 2026-12-22: **re-reads come into scope**. "A record per read-through" stays rejected: a Work keeps one Reading Status, keyed by its Work (ADR 0010).

- **Earlier Reads in the Reading Status.** An optional list, `earlierReads`, holds the finished reads before the current one, each with its start and finish days when known. The current read keeps `startedAt` and `finishedAt`. No new collection, no new permission.
- **Read again.** The Book page shows "Read again" when the status is *read*. It moves the current read to the list and starts a new one: status *reading*, start day today. Its toast has Undo. Only a finished read becomes an Earlier Read.
- **The status control keeps its rules** and never touches the list, *unread* included. Only the reader's remove takes an Earlier Read out. The reader corrects its days on the Book page; a finish day before the start day is refused, as on the current read.
- **Statistics.** Each Earlier Read counts as one book read, and its pages count again, in the period of its finish day, whatever the current status is. An Earlier Read with no day counts in All time and in no year, and its pages do not count. The "No date" filter of the Library includes a book with an Earlier Read with no finish day, so the reader can add it.

## Amendment 2026-12-22: a Reading Goal for the year (ATO-200)

A reader wants to set how many books they will read in a year, and see where they stand. Decisions of the owner (ATO-200 triage) and of the build:

- **What counts:** each read with a finish day in the year, the same number as "read" for that year: a manga Volume is one book, a book read again counts again, a read with no finish day does not count. A Label filter or "Owned only" changes the count, never the goal.
- **Where:** the Statistics screen of a year, and the share picture of that year (both formats). All time shows no goal. A Profile never shows it. The goal is a Library record (ADR 0010, amendment 2026-12-22).
- **The years offered:** the current year always, and every year with a goal, next to the years with a date. The current year opens first when it has a goal.
- **The plan line, current year only:** the books due by today are `goal × days passed ÷ days in the year`, rounded down, where days passed counts today and the year has 365 or 366 days (the device day, as everywhere in Statistics). The screen says "N ahead of plan", "N behind plan" or "on plan" for read − due. On 1 January nothing is due; on 31 December the whole goal is.
- **Reached:** read ≥ goal says "Goal reached" with no plan line, and the bar stops at full. A past year says "Goal reached: 30 of 24" or "12 of 24".
- **No goal:** one quiet "Set a Reading Goal" button, not an empty block.
- Rejected: rounding the difference instead of the books due, which puts a reader one book behind for a fraction of a book.

## Amendment 2026-12-22: Ratings in the Library and in Statistics (ATO-239)

A reader rates a Work (ATO-234) and wants to find the books they rated high, the books they still have to rate, and how they rate. Decisions of the owner, 2026-12-22, and of the build:

- **Whole stars.** A Rating is in half stars (1 to 10). Both places below group it by whole star, rounded down: 4 and 4.5 stars are in "4". A half star alone is in "1".
- **Library filter: a minimum.** A chip row "My rating": Any rating, 5 stars, 4+, 3+, 2+, 1+ star, No rating, with their counts while a search or filter is on, as the other chip rows. "1+ star" is every rated book. "No rating" is a book read (now, or in an Earlier Read) with no Rating: a book to rate. A book not yet read with no Rating is in neither. The row shows when a rated book is in what the other filters leave, or when the filter is on. Clear all removes it. The device keeps it with the rest of the Library state; a state saved before has none. The URL never holds it.
- **Statistics: a "My ratings" part.** The average Rating, in stars with one decimal in the language format ("4.3 out of 5", "4,3 sur 5"), one bar per whole star from 5 to 1 (all five, even at 0), and the number of books read with no Rating. The books are the Works finished in the period: a Work read twice in a year counts once in that year, a Work read in 2025 and in 2026 counts once in each, and once in All time. A read with no finish day counts in All time only. The Label filter and "Owned only" apply. With no rated Work, no average and no bars: only the line of books with no Rating, or nothing when no book was read. The Ratings need no Catalog fact.
- **Only on the reader's own Statistics screen.** A Profile keeps its six numbers; the share picture and the Home card do not change. The Ratings never leave the device in a new place.
- Rejected: an exact rating filter and a range (the owner's choice: a minimum answers "my best books"); counting a Work once per read in the bars (a book read again is not rated again).
