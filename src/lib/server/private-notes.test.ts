// ATO-238: a Private Note is never Shared. Nothing that shows a Library to
// someone else (Profile, Gift Check, share picture) or writes it to the PDS
// may read the note collection. Each of these files picks the collections it
// reads by name, so naming the note collection there is the only way in.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { noteCollection } from '../library/note';
import { publishedCollections } from '../sharing/published';

test('the note collection is never published, so the OAuth scope never asks for it', () => {
  expect(publishedCollections).not.toContain(noteCollection);
});

test.each([
  'src/pages/profile/[link].astro',
  'src/lib/library/profile-view.ts',
  'src/lib/server/gift-check-answer.ts',
  'src/lib/library/gift-check.ts',
  'src/lib/library/share-picture.ts',
  'src/islands/SharePicture.tsx',
  'src/lib/server/publishing.ts',
  'src/lib/server/public-repo.ts',
  'src/lib/library/library.ts',
])('%s never reads a Private Note', (file) => {
  const source = readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8');

  expect(source).not.toMatch(/app\.atomes\.note\b|noteCollection|listNotes|\/note'/);
});
