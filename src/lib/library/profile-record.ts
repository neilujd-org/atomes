// `app.atomes.profile`: the Public Profile as published on the reader's AT
// Protocol Account (ADR 0022, "Hosting"). It is not a Library record type: it
// has no place in `lexicons` (records.ts), so the Library API never accepts it
// and the export never lists it. Only the publishing service writes it, with
// the record key `self`.
import { Lexicons, parseLexiconDoc } from '@atproto/lexicon';
import profileLexicon from '../../../lexicons/app/atomes/profile.json';
import type { Statistics } from './stats';
import type { Parts } from './visible';

export const profileCollection = 'app.atomes.profile';
export const profileRkey = 'self';

export const profileLexicons = new Lexicons([parseLexiconDoc(profileLexicon)]);

export interface PublishedProfile {
  $type: typeof profileCollection;
  displayName: string;
  // Loans are never published: the part is left out.
  parts: Omit<Parts, 'loans'>;
  // Only with the Statistics part on (ATO-225).
  counts?: ProfileCounts;
  updatedAt: string;
}

export interface ProfileCounts {
  owned: number;
  readPerYear: { year: number; read: number }[];
}

// The numbers of the Profile Statistics (profileStatistics) that the record carries.
export function profileCounts({ owned, columns }: Statistics): ProfileCounts {
  return { owned: owned.copies, readPerYear: columns.groups.filter(({ read }) => read > 0).map(({ at, read }) => ({ year: Number(at), read })) };
}

export function publishedProfile(name: string, { owned, statuses, toBuy, follows, statistics }: Parts, now: Date, counts?: ProfileCounts): PublishedProfile {
  return { $type: profileCollection, displayName: name, parts: { owned, statuses, toBuy, follows, statistics }, ...(counts && { counts }), updatedAt: now.toISOString() };
}
