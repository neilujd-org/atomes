import { describe, expect, test } from 'vitest';
import { memorySpace } from './memory-space.fake';
import { joinNoteTexts, longestNote, noteLength } from './note-join';
import { listNotes, noteCollection, noteOf, saveNote, type Note } from './note';
import { lexicons } from './records';

const now = new Date('2026-12-22T10:00:00.000Z');
const later = new Date('2026-12-23T08:00:00.000Z');
const work = 'wd:Q673';
const isbn = '9782723478991';

describe('Private Note records', () => {
  test('a note is kept under its Work, with its line breaks, and matches its lexicon', async () => {
    const { space, stored } = memorySpace();

    await saveNote(space, work, isbn, '  First line\n\nSecond <b>line</b>\n', now);

    const [record] = stored(noteCollection);
    expect(record.rkey).toBe(work);
    expect(() => lexicons.assertValidRecord(noteCollection, record.value)).not.toThrow();
    expect(noteOf((await listNotes(space)).records, work)).toEqual({
      $type: noteCollection,
      work,
      isbn,
      text: 'First line\n\nSecond <b>line</b>',
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });
  });

  test('a changed note keeps its first date; an empty text deletes it', async () => {
    const { space, stored } = memorySpace();
    await saveNote(space, work, isbn, 'Good', now);
    const before = noteOf((await listNotes(space)).records, work);

    await saveNote(space, work, isbn, 'Better', later, before);
    expect(noteOf((await listNotes(space)).records, work)).toMatchObject({ text: 'Better', createdAt: now.toISOString(), updatedAt: later.toISOString() });

    await saveNote(space, work, isbn, ' \n ', later);
    expect(stored(noteCollection)).toEqual([]);
  });

  test('takes 10,000 characters as the reader sees them, and refuses one more', async () => {
    const { space, stored } = memorySpace();
    // Each family emoji is one character on screen and 25 UTF-8 bytes.
    const family = '👨‍👩‍👧‍👦';

    await saveNote(space, work, isbn, family.repeat(longestNote), now);
    expect(noteLength((stored(noteCollection)[0].value as Note).text)).toBe(longestNote);

    await expect(saveNote(space, 'wd:Q1', isbn, 'x'.repeat(longestNote + 1), now)).rejects.toThrow();
    expect(stored(noteCollection)).toHaveLength(1);
  });

  test('a record whose key is not its Work is no note', () => {
    const value = { work, isbn, text: 'x', createdAt: now.toISOString(), updatedAt: now.toISOString() };
    expect(noteOf([{ rkey: 'wd:Q1', value }], work)).toBeUndefined();
  });
});

describe('two notes of one Work', () => {
  test('join with an empty line between, the staying one first; a text already in it once', () => {
    expect(joinNoteTexts('Kept', 'Arriving')).toBe('Kept\n\nArriving');
    expect(joinNoteTexts('Same', 'Same')).toBe('Same');
    // A join stopped before the delete of the moving note: the next run adds nothing.
    expect(joinNoteTexts('Kept\n\nArriving', 'Arriving')).toBe('Kept\n\nArriving');
  });

  test('do not join over the limit', () => {
    expect(joinNoteTexts('x'.repeat(longestNote - 3), 'y')).toBe(`${'x'.repeat(longestNote - 3)}\n\ny`);
    expect(joinNoteTexts('x'.repeat(longestNote - 2), 'y')).toBeUndefined();
  });
});
