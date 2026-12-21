// Profiles (ADR 0022): what other readers see of an Account. An Account has a
// Profile only after its reader sets a display name (1 to 40 characters, not
// unique). `library.sqlite`, table `profile`. Not a reader record: it stays out
// of the export; an Account delete forgets it.
// The Profile page and these routes never name an Account or an email address:
// a visitor knows a Profile by its random link only.
//   GET  /api/profile         the settings of the reader: { name, audience, parts, indexing, link }
//   PUT  /api/profile         the same, with no link; 200 the settings; 400 InvalidProfile.
//   POST /api/profile/link    a new link; the old one stops working.
//   GET  /api/profile/search?q=  { profiles: [{ name, link }] }, readers with a name only.
// Always for the Account of the browser session: the routes check it first.
import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Language } from '../i18n/i18n';
import { allPartsOff, partNames, type Parts } from '../library/visible';
import type { AccountId } from './accounts';
import type { Guests } from './guests';

export const profilePath = '/api/profile';
export const audiences = ['private', 'shared', 'public'] as const;
export type Audience = (typeof audiences)[number];

export interface ProfileSettings {
  // Empty until the reader sets one.
  name: string;
  audience: Audience;
  parts: Parts;
  // A Public Profile page tells search engines not to list it until this is on.
  indexing: boolean;
  // Gift Check (ADR 0022): visitors with the link may ask whether an Edition is owned. Off by default.
  giftCheck: boolean;
}

export interface Profiles {
  // The defaults, and no link, for an Account with no display name.
  settings(account: AccountId): ProfileSettings & { link: string | null };
  // Makes the Profile (with its first link) or changes it. The name is checked by the caller.
  save(account: AccountId, settings: ProfileSettings): void;
  // Undefined for an Account with no Profile.
  newLink(account: AccountId): string | undefined;
  // The Profile behind a link, with its Account: for the server only, never sent.
  byLink(link: string): (ProfileSettings & { account: AccountId }) | undefined;
  // Profiles whose name holds the words (no case, no accents), but the one of `except`.
  search(words: string, except: AccountId | undefined): { name: string; link: string }[];
  // Account delete.
  forget(account: AccountId): void;
}

interface Row {
  account: AccountId;
  name: string;
  link: string;
  audience: Audience;
  parts: string;
  indexing: number;
  gift_check: number;
}

const newLink = () => randomBytes(24).toString('base64url');
const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const mostFound = 20;

// `db` has run `librarySteps` (migrations.ts).
export function createProfiles(db: DatabaseSync): Profiles {
  const settingsOf = (row: Row): ProfileSettings => ({
    name: row.name,
    audience: row.audience,
    parts: { ...allPartsOff, ...(JSON.parse(row.parts) as Partial<Parts>) },
    indexing: row.indexing === 1,
    giftCheck: row.gift_check === 1,
  });
  return {
    settings(account) {
      const row = db.prepare('select * from profile where account = ?').get(account) as Row | undefined;
      return row ? { ...settingsOf(row), link: row.link } : { name: '', audience: 'private', parts: allPartsOff, indexing: false, giftCheck: false, link: null };
    },
    save(account, { name, audience, parts, indexing, giftCheck }) {
      db.prepare(
        `insert into profile (account, name, link, audience, parts, indexing, gift_check) values (?, ?, ?, ?, ?, ?, ?)
         on conflict (account) do update set name = excluded.name, audience = excluded.audience, parts = excluded.parts, indexing = excluded.indexing, gift_check = excluded.gift_check`,
      ).run(account, name, newLink(), audience, JSON.stringify(parts), indexing ? 1 : 0, giftCheck ? 1 : 0);
    },
    newLink(account) {
      const link = newLink();
      return db.prepare('update profile set link = ? where account = ?').run(link, account).changes === 1 ? link : undefined;
    },
    byLink(link) {
      const row = db.prepare('select * from profile where link = ?').get(link) as Row | undefined;
      return row && { ...settingsOf(row), account: row.account };
    },
    search(words, except) {
      const wanted = plain(words.trim());
      if (!wanted) return [];
      const rows = db.prepare('select account, name, link from profile order by name').all() as Pick<Row, 'account' | 'name' | 'link'>[];
      return rows
        .filter(({ account, name }) => account !== except && plain(name).includes(wanted))
        .slice(0, mostFound)
        .map(({ name, link }) => ({ name, link }));
    },
    forget(account) {
      db.prepare('delete from profile where account = ?').run(account);
    },
  };
}

// The Profile access check: who may open the page of a link. `visitor` is the
// Account of the session, undefined when signed out. Shared and Private ask for
// a session (401: the page sends the visitor to sign in); Public asks for
// nothing. A signed-in reader who is neither the owner nor a Guest of a Private
// Profile gets `locked`: the display name and whether they asked, no part and
// no Account. Ignore and Block both read as `asked`: never a refusal.
// The headers are those of the page: never cached, and `noindex` for every
// Profile but a Public one whose reader allowed indexing.
export type Opened =
  | { status: 200; headers: Record<string, string>; profile: ProfileSettings & { account: AccountId }; locked?: undefined }
  | { status: 200; headers: Record<string, string>; locked: { name: string; asked: boolean }; profile?: undefined }
  | { status: 401 | 404; headers: Record<string, string> };

const noStore = { 'cache-control': 'no-store' };

export function openProfile(profiles: Pick<Profiles, 'byLink'>, guests: Pick<Guests, 'isGuest' | 'asked'>, link: string, visitor: AccountId | undefined): Opened {
  const profile = profiles.byLink(link);
  if (!profile) return { status: 404, headers: noStore };
  const mine = visitor === profile.account;
  if (!mine && profile.audience !== 'public' && !visitor) return { status: 401, headers: noStore };
  const headers = { ...noStore, 'x-robots-tag': 'noindex' };
  if (!mine && profile.audience === 'private' && visitor && !guests.isGuest(profile.account, visitor)) {
    return { status: 200, headers, locked: { name: profile.name, asked: guests.asked(profile.account, visitor) } };
  }
  const indexed = profile.audience === 'public' && profile.indexing;
  return { status: 200, headers: indexed ? noStore : headers, profile };
}

// The "Ask to see" of a signed-in reader on the Private Profile behind a link.
// Anything else (signed out, the owner, another Audience) does nothing; a
// blocked reader does nothing and still sees Asked.
export function askToSee(profiles: Pick<Profiles, 'byLink'>, guests: Pick<Guests, 'ask'>, link: string, visitor: AccountId | undefined, language?: Language): void {
  const profile = profiles.byLink(link);
  if (profile && visitor && visitor !== profile.account && profile.audience === 'private') guests.ask(profile.account, visitor, language);
}

export interface ProfileDeps {
  account: AccountId;
  profiles: Profiles;
  // The settings were saved (the Public Profile on the PDS follows).
  onChanged?: (account: AccountId) => void;
}

const reply = (status: number, body: unknown) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const invalid = (message: string) => reply(400, { error: 'InvalidProfile', message });

// Settings the reader sent, or the reason they are not settings.
function parse(body: unknown): ProfileSettings | string {
  const { name, audience, parts, indexing, giftCheck } = (body ?? {}) as Record<string, unknown>;
  if (typeof name !== 'string') return 'Send a display name.';
  const trimmed = name.trim();
  if (trimmed.length === 0 || [...trimmed].length > 40) return 'The display name has 1 to 40 characters.';
  if (!audiences.includes(audience as Audience)) return 'The Audience is Private, Shared or Public.';
  const sent = (parts ?? {}) as Record<string, unknown>;
  if (typeof indexing !== 'boolean' || typeof giftCheck !== 'boolean' || partNames.some((part) => typeof sent[part] !== 'boolean')) return 'Send each part, indexing and giftCheck as true or false.';
  return { name: trimmed, audience: audience as Audience, parts: Object.fromEntries(partNames.map((part) => [part, sent[part]])) as Parts, indexing, giftCheck };
}

export async function handleProfileRequest(request: Request, { account, profiles, onChanged }: ProfileDeps): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === `${profilePath}/search`) {
    if (request.method !== 'GET') return reply(405, { error: 'MethodNotAllowed', message: 'Use GET' });
    return reply(200, { profiles: profiles.search(url.searchParams.get('q') ?? '', account) });
  }
  if (url.pathname === `${profilePath}/link`) {
    if (request.method !== 'POST') return reply(405, { error: 'MethodNotAllowed', message: 'Use POST' });
    const link = profiles.newLink(account);
    return link ? reply(200, { link }) : reply(409, { error: 'NoProfile', message: 'Set a display name first.' });
  }
  if (url.pathname !== profilePath) return reply(404, { error: 'NotFound', message: 'Not found' });
  if (request.method === 'PUT') {
    const settings = parse(await request.json().catch(() => undefined));
    if (typeof settings === 'string') return invalid(settings);
    profiles.save(account, settings);
    onChanged?.(account);
  } else if (request.method !== 'GET') return reply(405, { error: 'MethodNotAllowed', message: 'Use GET or PUT' });
  return reply(200, profiles.settings(account));
}
