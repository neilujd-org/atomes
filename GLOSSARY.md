# Atomes

A personal library tracker for one reader: what they own, what they have read, and which series have new volumes they don't have yet.

Each term gives the French word the UI uses for it (`_French_`), so a term reads the same on every screen.

## Library

**Library**:
Everything the reader owns or has read, across all their devices.
_Avoid_: Collection, catalogue, bookshelf
_French_: Bibliothèque

**Work**:
A story or text, independent of how it was published (e.g. "Dune", "One Piece volume 12").
_Avoid_: Book, title
_French_: Œuvre

**Edition**:
A specific publication of a Work, usually identified by an ISBN (publisher, language, format).
_Avoid_: Version, release, book
_French_: Édition

**Copy**:
A physical item the reader owns, which is an instance of an Edition. One Copy can contain several Works (an omnibus covering Volumes 1–3). It holds the day the reader got it, when known.
_Avoid_: Book, item, possession
_French_: Exemplaire

**Cover Photo**:
A photo the reader takes of a book the Catalog has no cover for, used as its cover on the reader's own screens. It belongs to an ISBN of the reader's Library: the Copies of that ISBN share it, and it goes with the last of them. It stays on the Atomes instance, private to the reader: a Profile, a Gift Check or a share picture never shows it, and it never goes to the PDS.
_Avoid_: custom cover, user cover, picture
_French_: Photo de couverture

**Loan**:
The lending of a Copy to someone, from the day it leaves until it comes back. A Copy with an open Loan is lent; past Loans stay as the Copy's history.
_Avoid_: Lent To, borrowing
_French_: Prêt

**Catalog**:
The shared reference of Works, Editions, Series and their release dates that readers' Libraries point to. It belongs to no single reader.
_Avoid_: Database, book index
_French_: Catalogue

## Reading

**Reading Status**:
Where the reader stands with a Work: *unread*, *reading*, *paused* (French: *en pause*), *read* or *abandoned*. *Paused* is a book stopped for a while, not given up: it is not read now, and it keeps its start day. It belongs to the Work, not to a Copy, and it can exist without any Copy (borrowed, library, ebook, or a Copy the reader no longer has). It holds the day the reader started the Work and the day they finished it, when known (the current read), and its Earlier Reads.
_Avoid_: Progress, state
_French_: Statut de lecture

**Earlier Read**:
A finished read of a Work before the current one, kept in its Reading Status with its start and finish days, when known. "Read again" on the Book page makes the current read an Earlier Read and starts a new one. Each Earlier Read counts as one book read in Statistics, in the period of its finish day; one with no day counts in All time only.
_Avoid_: Re-read record, read-through
_French_: Lecture précédente

**Rating**:
The reader's mark for a Work: 5 stars, with halves. It belongs to the Work, as the Reading Status does, and stays through every read; a new Rating replaces the old one. A Work has at most one, and a Series has none. Rating a Work needs no Copy and no other Reading Status than *unread*. It shows on the Profile with the Reading Statuses.
_Avoid_: Score, grade, review
_French_: Note

**Label**:
A word the reader attaches to Works or to a Series to group and filter them by theme or category (e.g. Sci-fi, Manga, To re-read). A Label on a Series applies to every Work of that Series, including Volumes added later. Labels are personal: a Profile never shows their names. The Catalog may suggest some from a Work's subjects.
_Avoid_: Tag, genre, category, shelf
_French_: Étiquette

**Reading Goal**:
The number of books a reader means to read in one year. Each read with a finish day in that year counts against it, the same count as "read" in Statistics. It is personal: a Profile never shows it.
_Avoid_: Challenge, target, objective
_French_: Objectif de lecture

**Private Note**:
A plain text the reader writes about a Work, shown as "My note" on the Book page: one per Work, at most 10,000 characters, with line breaks and no formatting. It needs no Copy and no Reading Status. It is personal: only the reader reads it; no Profile shows it, for any Audience, and it is never written to the PDS. In French, *note* stays the word for Rating.
_Avoid_: Review, comment, annotation, note (alone)
_French_: Commentaire privé ("Mon commentaire" on the Book page)

**Owned-Unread**:
A Work the reader has at least one Copy of and whose Reading Status is *unread*.
_Avoid_: Backlog, to-read pile, TBR
_French_: Possédé non lu

## Series

**Series**:
An ordered set of Works published as numbered or sequential Volumes (manga, comics, novel sagas).
_Avoid_: Saga, collection, franchise
_French_: Série

**Volume**:
A Work's position within a Series.
_Avoid_: Tome, issue, book
_French_: Tome

**Edition Line**:
A Series as published by one publisher, in one language and format (e.g. One Piece, Glénat, French, standard). The reader collects a Series in one Edition Line at a time and may switch from a given Volume onward. A Copy from another Edition Line can count as one of its Volumes: a Volume from another edition. The app names an Edition Line by its publisher and the years of its Editions (e.g. Glénat · 1993–2000), so two editions of one publisher read apart.
_Avoid_: Collection, imprint, version

**Volume from another edition**:
A Copy from another Edition Line of the Series, or from no line, that the reader counts as a Volume of their followed line (e.g. the Original edition's Volume 8 in the Dragon Ball 1993 line). It is a single Volume with the same number. The reader confirms it; the app never decides from the data. It is owned: not a Missing Volume, not on To Buy, not a New Volume. A Copy that already shares its Work with a Volume of the line shows the same way, with no question.
_Avoid_: Substitute, replacement, mixed edition, swap
_French_: Tome d'une autre édition

**Series Correction**:
A reader's fix of the Catalog: the Series or Volume number of an Edition, or a new Series made by hand. It serves every reader of the instance, and a Catalog fill never overwrites it.
_Avoid_: Override, edit, manual Series
_French_: Correction de série

**Followed Series**:
A Series, in a given Edition Line, that the app watches for New Volumes. A Series becomes followed automatically when the reader marks one of its Volumes read.
_Avoid_: Subscription, watchlist
_French_: Série suivie

**Dropped Series**:
A Series the reader has deliberately stopped following. It is separate from abandoning a Volume: abandoning one suggests dropping the Series but doesn't do it. Saying no to new Volume alerts during Series Onboarding also drops the Series, so marking a Volume read later does not follow it.
_Avoid_: Unfollowed, cancelled, abandoned series
_French_: Série arrêtée

**New Volume**:
A Volume of a Followed Series released in the reader's Edition Line after they followed the Series, that they don't own and have not read. It stops being new when the reader owns it, reads it, drops the Series or dismisses it. A Volume they are behind on is on To Buy, but is not a New Volume. The app sends a push for a New Volume; it shows on To Buy with a "New" mark.
_Avoid_: Release, update, new tome
_French_: Nouveau tome

**Upcoming Volume**:
A Volume of a Followed Series that has been announced in the reader's Edition Line but isn't in shops yet. Its day may be unknown ("date not known"); with no day, it stays Upcoming at most 90 days. It sends no push.
_Avoid_: Pre-order, announcement
_French_: Tome à paraître

**Release Report**:
A reader's statement that a Volume is out, or is announced for a date, in a given Edition Line. It is **Unconfirmed** until a BnF record matches it or the Admin approves it; only then does it count for every follower. An Unconfirmed report is deleted after 60 days.
_Avoid_: Submission, tip, announcement
_French_: Signalement de parution

**Unconfirmed**:
The state of a Release Report that no BnF record and no Admin has confirmed yet. Only the reporter, the Admin, and readers who turned on the Experimental switch see it, and it sends no push.
_Avoid_: Pending, unverified, draft
_French_: Non confirmé

**Dismiss**:
The reader's choice that a New Volume is no longer new for them, without owning or reading it. It is Private and the same on every device.
_Avoid_: Hide, ignore, mark as seen
_French_: Écarter

**Missing Volume**:
A Volume of a Followed Series, earlier than the latest one the reader owns, that they don't own and have not read. A Volume the reader read but no longer owns is not missing.
_Avoid_: Gap, hole
_French_: Tome manquant

## Buying

**To Buy**:
The reader's list of Editions they intend to acquire: the Volumes of Followed Series that are in shops in the reader's Edition Line and that they don't own, plus the Editions added by hand. The Volumes of Followed Series appear on it automatically: the Missing Volumes and every Volume after the latest one owned that the reader has not read. Upcoming Volumes do not.
_Avoid_: Wishlist, shopping list, want-to-read
_French_: À acheter

## Visibility

**Profile**:
What other people see of an Account: a display name and the part of the Library the reader lets them see. People open it from a link; readers of the same instance can also find it by name. What it shows is the same for every Audience.
_Avoid_: Public page, account page, user page
_French_: Profil

**Audience**:
Who can see a reader's Profile: Private, Shared or Public. A Profile has one Audience at a time, and the reader can change it at any time.
_Avoid_: Privacy level, visibility, mode
_French_: Audience

**Private**:
The Audience by default: only the reader and their Guests see the Profile. Other readers of the instance can still find it by name and ask to become a Guest.
_Avoid_: Secret, locked
_French_: Privé

**Shared**:
The Audience where every reader of the same instance sees the Profile, with no need to ask.
_Avoid_: Published, friends-only
_French_: Partagé

**Public**:
The Audience where anyone sees the Profile, with no Account. Only a Public Profile can also be published on the reader's AT Protocol Account. Once Public, a Profile may be copied by others: making it Private again does not remove those copies.
_Avoid_: Published, open
_French_: Public

**Guest**:
A reader of the same instance who asked to see a Private Profile and whom its reader accepted. The reader can remove a Guest at any time.
_Avoid_: Friend, follower, Invite (an Invite creates an Account)
_French_: Lecteur autorisé

**Hidden**:
A Work, Series or Label that the reader keeps off their Profile, whatever its Audience. Hiding a Series or a Label hides each of its Works. Gift Check answers *doesn't have it* for a Hidden Work.
_Avoid_: Private (an Audience), secret, excluded
_French_: Masqué

**Gift Check**:
The answer to "does this reader already have this Edition?", asked by someone else from the reader's Profile, usually before buying a gift: *has it*, *has another Edition*, *wants it* (it is on To Buy) or *doesn't have it*. The reader turns it on or off, with any Audience, and sees only how many checks were made, never who asked or what. A Hidden Work, Series or Label always answers *doesn't have it*.
_Avoid_: Book checker, lookup, Shelf Check (the reader's own check)
_French_: Vérification cadeau

## Account

**Account**:
What a reader signs in to on an Atomes instance. It holds the reader's Library, and the reader reaches it with an email address, a linked AT Protocol Account, or both. An Account with no activity for 2 years is deleted, after one warning mail when it has an email address.
_Avoid_: User, profile (a Profile is what others see of it), member
_French_: Compte

**Sign-in Code**:
A short number sent to the reader's email address, which proves that the address is theirs. It works once and for a few minutes.
_Avoid_: Password, OTP, verification code, magic link
_French_: Code de connexion

**AT Protocol Account**:
An account on the AT Protocol network (for example a Bluesky account) that a reader may link to their Account. It is a second way to sign in, and it is where a Public Profile can be published.
_Avoid_: PDS, DID, handle (in text shown to the reader)
_French_: Compte AT Protocol

**Space**:
The private place on the reader's AT Protocol Account where Atomes can also keep their Library, when the reader asks for it. Only the reader and the apps they allow can read it, and its host can read it too. Atomes keeps its own copy.
_Avoid_: PDS, repo, vault, cloud
_French_: Espace

**Invite**:
A link, made by an Admin of an Atomes instance or by a reader, that lets one person create an Account. It works once, for 14 days. A reader makes one in Settings, and only one person can create an Account with the Invites of a reader; an Admin has no limit.
_Avoid_: Allow-list, access code, referral
_French_: Invitation

**Access Request**:
What a person with no Account sends from the instance, when it allows it, to ask for one: an email address and an optional message. An Admin approves it, which adds the Account and sends the person one mail, or declines it, which deletes it with no mail. An unanswered request is deleted after 30 days.
_Avoid_: Waitlist, sign-up, application, Invite request (an approved request makes an Account, not an Invite)
_French_: Demande d'accès

**Operator**:
The person who runs an Atomes instance and answers for it: the data controller that the Privacy notice names. The operator has the server, so they can read every Library it keeps.
_Avoid_: Owner, host, publisher (for the person who runs the instance)
_French_: Opérateur

**Admin**:
An Account with the role that opens the admin panel. An Admin makes Invites with no limit, adds and deletes Accounts, and sees how each Account uses the instance. The operator makes the first Admin with a script; an Admin can grant the role to another Account.
_Avoid_: Owner, moderator, superuser, staff
_French_: Administrateur

**Account Reference**:
The short code that names an Account in the admin panel, in place of its email address or its AT Protocol Account. It never changes, and it does not say who the reader is.
_Avoid_: Account code (a Sign-in Code is a different thing), pseudonym, user ID
_French_: Référence de compte

**Admin Log**:
The list of what Admins did in the admin panel and with the role script: who, when, which action, and on which Account or Invite. It keeps no copy of the data, and a line stays 12 months.
_Avoid_: Audit trail, history, activity log
_French_: Journal d’administration

## Capture

**Quick Add**:
Adding a Copy to the Library right after acquiring it, mainly by scanning the ISBN barcode, with cover recognition as a fallback.
_Avoid_: Import, scan-in
_French_: Ajout rapide

**Typed Book**:
A Copy whose ISBN no source knew when the reader added it, so the reader typed its title, authors or Series. Its Work is the Work of that one Edition. When the Catalog later knows the ISBN, the Book page offers to use the Catalog details: the reader moves the book to the Catalog Work, and the typed details stay in the Copy.
_Avoid_: Manual book, custom book
_French_: Livre saisi

**Shelf Check**:
The answer to "do I have this book?" (usually in a shop): whether the reader already owns it, has read it, or is missing it from a Series. It starts from a scan of the barcode, a typed ISBN, or an Edition picked in Search (the two modes of Check a book, Scan and Search). The scan and the typed ISBN must work offline; offline, Search finds only the books this device keeps. When the reader buys the book, a Shelf Check ends in a Quick Add; when they want it, in To Buy.
_Avoid_: Lookup, in-store mode
_French_: Vérification en rayon

**Series Onboarding**:
The step after Quick Add of a Volume (or "I have it" in Search) whose Series the reader neither follows nor dropped, when the app asks which of its Volumes the reader already owns. Volumes already in the Library show as kept.
_Avoid_: Series import, bulk add
_French_: Ajout d'une série

**Search**:
The step from words to a Work to an Edition, when the reader has no ISBN: finding a Work, a Series or an Author by title or author words. A Work shows once, under any of its titles, old or new, in any language ("Dix petits nègres" finds "Ils étaient dix"). The reader opens it and picks one of its Editions, which gets the Shelf Check answer; from there it goes to To Buy or, when they have it, becomes a Copy, the same way Quick Add does. It is the Search mode of Check a book. With no connection, it finds only the books this device keeps for Shelf Check, by their own titles.
_Avoid_: Lookup, browse
_French_: Recherche

**Preferred Language**:
The language of the Editions that Search shows to the reader. It follows the app language until the reader changes it, and can be "All languages". When the words searched are a title in another language, Search also shows the Editions in that language, apart.
_Avoid_: Book language, reading language, locale
_French_: Langue préférée
