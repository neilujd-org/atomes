// The schemas of `library.sqlite` and `auth.sqlite`, one step per change
// (migrate.ts). `library.sqlite` is backed up and holds the readers' records
// (ADR 0016), so a step must keep every row: add a step at the end of a list;
// never edit or remove one. instance.ts runs them once, before any store opens.
import { newAccountId, type AccountId, type Did } from './accounts';
import type { Step } from './migrate';

// The Library (library-store.ts) and the sharing choices (sharing.ts), as
// before versioned migrations. Files made before have user_version 0 and these
// tables already. `rev` grows with each write of a reader: a device asks for
// the records changed since the last `rev` it has (ADR 0012). `purged` keeps,
// per reader, the newest rev of a purged tombstone.
const libraryV0: Step = (db) =>
  db.exec(`
    create table if not exists record (
      did text not null,
      collection text not null,
      rkey text not null,
      value text,
      rev integer not null,
      updated_at text not null,
      deleted integer not null default 0,
      primary key (did, collection, rkey)
    );
    create index if not exists record_rev on record (did, rev);
    create table if not exists purged (
      did text primary key,
      rev integer not null
    );
    create table if not exists shared_category (
      did text not null,
      category text not null,
      primary key (did, category)
    );
    create table if not exists private_work (
      did text not null,
      work text not null,
      primary key (did, work)
    );
    create table if not exists sharing_pending (
      did text primary key
    );
  `);

// Sign-in state (auth-store.ts), as before versioned migrations.
const authV0: Step = (db) =>
  db.exec(`
    create table if not exists oauth_state (
      key text primary key,
      sealed text not null,
      created_at integer not null
    );
    create table if not exists oauth_session (
      did text primary key,
      sealed text not null,
      updated_at integer not null
    );
    create table if not exists browser_session (
      token_hash text primary key,
      did text not null,
      handle text not null,
      expires_at integer not null
    );
    create index if not exists browser_session_did on browser_session (did);
  `);

// The tables that hold a reader's rows, keyed by owner.
const ownedTables = ['record', 'purged', 'shared_category', 'private_work', 'sharing_pending'] as const;

// Accounts (ADR 0016, accounts.ts): an Account for each DID that owns a row,
// with the DID as its identity, and every row moves from the DID to the
// Account, under the same keys. No reverse: back up first.
const libraryV1: Step = (db) => {
  db.exec(`
    create table account (
      id text primary key,
      created_at text not null
    );
    create table identity (
      kind text not null check (kind in ('did', 'email')),
      value text not null,
      account text not null references account (id),
      primary key (kind, value),
      unique (account, kind)
    );
  `);
  const owners = db.prepare(ownedTables.map((table) => `select did from ${table}`).join(' union ')).all() as { did: string }[];
  const now = new Date().toISOString();
  for (const { did } of owners) {
    const account = newAccountId();
    db.prepare('insert into account (id, created_at) values (?, ?)').run(account, now);
    db.prepare("insert into identity (account, kind, value) values (?, 'did', ?)").run(account, did);
  }
  for (const table of ownedTables) {
    db.exec(`
      alter table ${table} rename column did to account;
      update ${table} set account = (select account from identity where kind = 'did' and value = ${table}.account);
    `);
  }
};

// Browser sessions hold the Account, not the DID: each open session moves to
// the Account of its DID, so no reader is signed out. `accounts` is the
// library.sqlite that has run librarySteps.
const authV1 =
  (accounts: { ofDid(did: Did): AccountId }): Step =>
  (db) => {
    db.exec(`
      drop index browser_session_did;
      alter table browser_session rename column did to account;
      create index browser_session_account on browser_session (account);
    `);
    const dids = db.prepare('select distinct account as did from browser_session').all() as { did: Did }[];
    const move = db.prepare('update browser_session set account = ? where account = ?');
    for (const { did } of dids) move.run(accounts.ofDid(did), did);
  };

// Invites (invites.ts): the hash of each token, never the token. `used_by` is
// the Account the Invite made.
const libraryV2: Step = (db) =>
  db.exec(`
    create table invite (
      token_hash text primary key,
      expires_at integer not null,
      used_by text references account (id),
      used_at integer
    );
  `);

// Sign-in Codes and sign-in limits (sign-in-codes.ts). An address is kept
// only as its SHA-256 hash, a code only as a hash with that address.
const authV2: Step = (db) =>
  db.exec(`
    create table sign_in_code (
      address_hash text primary key,
      code_hash text not null,
      expires_at integer not null,
      attempts_left integer not null
    );
    create table sign_in_limit (
      key text primary key,
      window_start integer not null,
      count integer not null
    );
  `);

// Invites that readers make in Settings (CORE-134): `made_by` is the Account
// that made it, null for the owner script.
const libraryV3: Step = (db) =>
  db.exec(`
    alter table invite add column made_by text references account (id);
    create index invite_made_by on invite (made_by);
  `);

// The Admin role (ADR 0020, roles.ts). `granted_by`: the Admin who granted
// it; null for scripts/role.ts.
const libraryV4: Step = (db) =>
  db.exec(`
    create table account_role (
      account text not null references account (id),
      role text not null check (role in ('admin')),
      granted_by text,
      granted_at integer not null,
      primary key (account, role)
    );
  `);

// The Admin Log (ADR 0020, admin-log.ts). No foreign key: a line stays when
// its Account goes.
const libraryV5: Step = (db) =>
  db.exec(`
    create table admin_action (
      id integer primary key,
      at integer not null,
      admin text,
      action text not null,
      target text,
      detail text
    );
    create index admin_action_at on admin_action (at);
  `);

// The last active day of an Account (ADR 0020): a calendar day in UTC, written
// once a day at most (accounts.ts, `seen`). Filled from the day of the last
// Library write, the only activity date the instance had; null with no write.
const libraryV6: Step = (db) =>
  db.exec(`
    alter table account add column last_active_day text;
    update account set last_active_day = (select substr(max(updated_at), 1, 10) from record where record.account = account.id);
  `);

// An Invite keeps its origin and a label (ADR 0020): a reader in Settings, an
// Admin in the panel, or scripts/invite.ts. The Invites made before: those
// with a maker are reader Invites, the others script Invites.
const libraryV7: Step = (db) =>
  db.exec(`
    alter table invite add column origin text not null default 'script' check (origin in ('reader', 'admin', 'script'));
    alter table invite add column label text;
    update invite set origin = 'reader' where made_by is not null;
  `);

// An Account keeps that an Admin added it by its email address, with no
// Invite (ADR 0020). No Account made before was added.
const libraryV8: Step = (db) => db.exec('alter table account add column added_by_admin integer not null default 0');

// The day this version first started on the instance (ADR 0023): a follow
// saved before has no `since`, and counts from it (new-volumes-api.ts).
const libraryV9: Step = (db) =>
  db.exec(`
    create table launch_day (
      feature text primary key,
      day text not null
    );
    insert into launch_day (feature, day) values ('new-volumes', date('now'));
  `);

// Web Push (ADR 0023, push.ts): the subscription of each device that turned
// New Volume alerts on, with the language of its push text (the instance
// keeps no Account language), and the New Volumes a push already listed.
// Not reader records: they stay out of the export.
const libraryV10: Step = (db) =>
  db.exec(`
    create table push_subscription (
      account text not null,
      endpoint text not null,
      p256dh text not null,
      auth text not null,
      device text not null,
      language text not null,
      created_day text not null,
      primary key (account, endpoint)
    );
    create table push_sent (
      account text not null,
      volume text not null,
      day text not null,
      primary key (account, volume)
    );
  `);

// The switches of an Account that every device shares (experimental.ts): a
// row is a switch the reader turned on. Not reader records: they stay out of
// the export.
const libraryV11: Step = (db) =>
  db.exec(`
    create table account_setting (
      account text not null,
      name text not null,
      primary key (account, name)
    );
  `);

// The once-a-night cap of Web Push counts only the nightly watch (push.ts):
// a manual run (`scripts/watch.ts --day`) sends what no push listed yet,
// and leaves the push of the night to come.
const libraryV12: Step = (db) => db.exec('alter table push_sent add column nightly integer not null default 1');

// Access Requests (ADR 0025): one row for each address that asks for an
// Account, until an Admin answers or 30 days pass (access-requests.ts). An
// Account an Admin adds from a request keeps that it came from one.
const libraryV13: Step = (db) =>
  db.exec(`
    create table access_request (
      id text primary key,
      email text not null unique,
      message text,
      language text not null,
      created_at integer not null
    );
    alter table account add column added_from_request integer not null default 0;
  `);

// Profiles (ADR 0022, profile.ts): one row for each Account that set a display
// name. `link` is random and unique; `parts` is the JSON of the six switches.
// Not a reader record: it stays out of the export for now.
const libraryV14: Step = (db) =>
  db.exec(`
    create table profile (
      account text primary key,
      name text not null,
      link text not null unique,
      audience text not null default 'private',
      parts text not null,
      indexing integer not null default 0
    );
  `);

// Hidden (ADR 0022, hidden.ts): the Works, Series and Labels a reader keeps off
// their Profile, by Catalog identifier (Label: record key), with the name the
// reader saw, for their own list. Kept here only: no PDS record, but part of
// the export.
const libraryV15: Step = (db) =>
  db.exec(`
    create table hidden (
      account text not null,
      kind text not null,
      id text not null,
      name text not null default '',
      primary key (account, kind, id)
    );
  `);

// Guests of a Private Profile (ADR 0022, guests.ts): pairs of Account ids.
// `ignored` keeps an ignored request, so the visitor still sees Asked.
// Not reader records: out of the export.
const libraryV16: Step = (db) =>
  db.exec(`
    create table guest_request (owner text not null, visitor text not null, ignored integer not null default 0, primary key (owner, visitor));
    create table guest (owner text not null, visitor text not null, primary key (owner, visitor));
    create table guest_block (owner text not null, visitor text not null, primary key (owner, visitor));
    create index guest_request_visitor on guest_request (visitor);
    create index guest_visitor on guest (visitor);
    create index guest_block_visitor on guest_block (visitor);
  `);

// Gift Check (ADR 0022, gift-checks.ts). `profile.gift_check`: the switch, off
// by default. `gift_check_use`: the checks of one visitor on one Profile in one
// day, the visitor only as a hash and only until the day ends. `gift_check_day`:
// the checks answered on a Profile each day, for the daily total and the
// count of the last 30 days: no ISBN and no visitor.
const libraryV17: Step = (db) =>
  db.exec(`
    alter table profile add column gift_check integer not null default 0;
    create table gift_check_use (profile text not null, day text not null, visitor text not null, count integer not null, primary key (profile, day, visitor));
    create table gift_check_day (profile text not null, day text not null, count integer not null, primary key (profile, day));
  `);

// Publishing a Public Profile on the AT Protocol Account (ADR 0022, "Hosting",
// publishing.ts): one row for each Account that turned it on, or that still has
// to delete what it published. `enabled`: the switch; `pending`: the PDS does
// not match yet. Not a reader record: out of the export.
const libraryV18: Step = (db) =>
  db.exec(`
    create table pds_publish (
      account text primary key,
      enabled integer not null default 0,
      pending integer not null default 0
    );
  `);

// Profiles replace sharing by category (ADR 0022, "At the deploy"; ADR 0003,
// amendment 2026-11-28). Every reader starts Private: each reader with a
// Shared category waits to be deleted from the PDS (`sharing_pending`, which
// sharing.ts empties as the OAuth session allows, now or at the next sign-in)
// and gets the one-time notice (`account_setting`, sharing-notice.ts). Then the
// sharing tables go: a Private Work does not become a Hidden mark. No reverse:
// back up first.
const libraryV19: Step = (db) =>
  db.exec(`
    insert or ignore into sharing_pending (account) select distinct account from shared_category;
    insert or ignore into account_setting (account, name) select distinct account, 'sharing-ended-notice' from shared_category;
    drop table shared_category;
    drop table private_work;
  `);

// The language of the visitor's app when they asked (guests.ts), for the one
// mail to a new Guest (ADR 0022, guest-mail.ts): no Account language is stored.
const libraryV20: Step = (db) => db.exec('alter table guest_request add column language text');

// The records this instance wrote to the PDS of each Account (publishing.ts,
// ATO-75): the sync overwrites and deletes only these, with the CID of its last
// write as `swapRecord` (ATO-198); a record another writer made stays.
// `intent`: the content of a write sent and not yet answered (an answer can be
// lost after the PDS applied it); a record with that content is this
// instance's too. `claim`: the Account published before this list existed, so its next
// complete sync takes every record of the published collections on the PDS as
// written here, once. Not reader records: out of the export.
const libraryV21: Step = (db) =>
  db.exec(`
    create table pds_record (
      account text not null,
      collection text not null,
      rkey text not null,
      cid text,
      intent text,
      primary key (account, collection, rkey)
    );
    alter table pds_publish add column claim integer not null default 0;
    update pds_publish set claim = 1;
  `);

// Cover Photos (cover-photos.ts, ATO-34): the reader's own JPEG for a book of
// their Library with no Catalog cover, one per Account and ISBN. A reader record
// in the export, not on the PDS.
const libraryV22: Step = (db) =>
  db.exec(`
    create table cover_photo (
      account text not null,
      isbn text not null,
      bytes blob not null,
      version text not null,
      primary key (account, isbn)
    );
  `);

// The link of an Admin to their Inventaire account (ATO-202): the session
// cookie sealed with SESSION_ENCRYPTION_KEY, never the password.
const libraryV23: Step = (db) =>
  db.exec(`
    create table inventaire_link (
      account text primary key,
      username text not null,
      cookie text not null,
      linked_at integer not null
    );
  `);

// The day the warning mail before the delete of an inactive Account was sent
// (inactive-accounts.ts, ATO-78): null with no warning, cleared by activity.
const libraryV24: Step = (db) => db.exec('alter table account add column inactive_warning_day text');

export const librarySteps: readonly Step[] = [
  libraryV0,
  libraryV1,
  libraryV2,
  libraryV3,
  libraryV4,
  libraryV5,
  libraryV6,
  libraryV7,
  libraryV8,
  libraryV9,
  libraryV10,
  libraryV11,
  libraryV12,
  libraryV13,
  libraryV14,
  libraryV15,
  libraryV16,
  libraryV17,
  libraryV18,
  libraryV19,
  libraryV20,
  libraryV21,
  libraryV22,
  libraryV23,
  libraryV24,
];
export const authSteps = (accounts: { ofDid(did: Did): AccountId }): readonly Step[] => [authV0, authV1(accounts), authV2];
