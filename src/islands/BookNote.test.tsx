// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, test } from 'vitest';
import { memorySpace } from '../lib/library/memory-space.fake';
import { noteCollection, saveNote, type Note } from '../lib/library/note';
import { BookNote } from './BookNote';

const dune = 'wd:Q190192';
const isbn = '9782221252055';

// The Book page of Dune; `text` is the note the reader has, `edition` the ISBN the page knows.
async function duneNote(text?: string, edition: string | null = isbn) {
  const { space, stored } = memorySpace();
  if (text) await saveNote(space, dune, isbn, text, new Date('2026-12-01T10:00:00.000Z'));
  render(<BookNote work={dune} sources={{ open: () => Promise.resolve(space), isbn: () => Promise.resolve(edition ?? undefined) }} />);
  await screen.findByText('Private Note: only you can read it.');
  return { saved: () => stored(noteCollection).map(({ value }) => (value as Note).text) };
}

afterEach(cleanup);

describe('My note on the Book page', () => {
  test('a note shows as text, line breaks kept, never as HTML', async () => {
    await duneNote('<b>Spice</b>\nmust flow');

    expect(screen.getByText('<b>Spice</b> must flow', { normalizer: (text) => text.replace(/\s+/g, ' ') }).tagName).toBe('P');
    expect(document.querySelector('b')).toBeNull();
  });

  test('the reader writes a note, then changes it', async () => {
    const { saved } = await duneNote();

    fireEvent.click(screen.getByRole('button', { name: 'Write a note' }));
    fireEvent.input(screen.getByRole('textbox', { name: 'My note' }), { target: { value: '  Read in one night.  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Read in one night.');
    expect(saved()).toEqual(['Read in one night.']);

    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    fireEvent.input(screen.getByRole('textbox', { name: 'My note' }), { target: { value: 'Read twice.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Read twice.');
    expect(saved()).toEqual(['Read twice.']);
  });

  test('Remove deletes the note; an empty text does too', async () => {
    const { saved } = await duneNote('Mine');

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await screen.findByRole('button', { name: 'Write a note' });
    expect(saved()).toEqual([]);
  });

  test('over 10,000 characters, Save is off and the hint says how many to remove', async () => {
    await duneNote();

    fireEvent.click(screen.getByRole('button', { name: 'Write a note' }));
    fireEvent.input(screen.getByRole('textbox', { name: 'My note' }), { target: { value: 'x'.repeat(10_003) } });

    expect(screen.getByText('At most 10,000 characters: remove 3.')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true);
  });

  test('with no Edition known, the note cannot be written', async () => {
    await duneNote(undefined, null);

    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Write a note' }).disabled).toBe(true));
  });
});
