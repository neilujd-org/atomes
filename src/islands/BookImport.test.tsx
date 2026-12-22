// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, test } from 'vitest';
import type { ImportedBook } from '../lib/library/imported-book';
import type { BookImportReport } from '../lib/server/book-import';
import { BookImport, type BookImportClient } from './BookImport';

const book = (title: string, isbn: string | null, extra: Partial<ImportedBook> = {}): ImportedBook => ({
  title,
  authors: [],
  isbn,
  status: 'read',
  earlierReads: [],
  owned: false,
  ...extra,
});
const books = [book('One Piece 56', '9782723478991'), book('Unknown', '9791099999993'), book('Le Petit Prince & <friends>', null), book('Busy', '9782070612758')];
const report: BookImportReport = {
  added: 1,
  replaced: 0,
  kept: 0,
  copies: 1,
  skipped: 0,
  notMatched: [{ title: 'Le Petit Prince & <friends>', isbn: null }],
  duplicates: [],
  notes: 2,
  notesLeftOut: [{ title: 'A very long title that does not fit on one line of a phone', reason: 'HasNote' }],
  notesNotMatched: 1,
};

// The Catalog finds One Piece, knows no Unknown, and cannot answer Busy the first time.
function fakeServer(linked?: string) {
  const server = { read: [] as string[], busy: true, sent: undefined as ImportedBook[] | undefined };
  const client: BookImportClient = {
    linked: () => Promise.resolve(linked),
    read: (handle) => {
      server.read.push(handle);
      return Promise.resolve({ books });
    },
    check: (isbns) => {
      if (isbns.includes('9782070612758') && server.busy) {
        server.busy = false;
        return Promise.reject(new TypeError('busy'));
      }
      return Promise.resolve({ found: isbns.filter((isbn) => isbn !== '9791099999993'), notFound: isbns.filter((isbn) => isbn === '9791099999993') });
    },
    send: (sent) => {
      server.sent = sent;
      return Promise.resolve(report);
    },
  };
  render(<BookImport client={client} batch={2} />);
  return server;
}

afterEach(cleanup);

describe('Import from BookHive in Settings', () => {
  test('reads the linked AT Protocol Account, shows the preview, checks again, imports and reports', async () => {
    const server = fakeServer('reader.example.com');
    const read = await screen.findByRole<HTMLButtonElement>('button', { name: 'Read my BookHive library' });
    await waitFor(() => expect(read.disabled).toBe(false));
    fireEvent.click(read);

    expect(await screen.findByText('4 books: 1 found in the Catalog, 2 not found, 1 not checked.')).toBeTruthy();
    expect(server.read).toEqual(['']);
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByText('4 books: 2 found in the Catalog, 2 not found, 0 not checked.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Import into my Library' }));
    expect(await screen.findByText('Import finished: 1 added, 0 updated, 0 kept.')).toBeTruthy();
    expect(server.sent).toEqual(books);
    expect(screen.getByText('1 Copy added.')).toBeTruthy();
    expect(screen.getByText('2 reviews added as Private Notes.')).toBeTruthy();
    expect(screen.getByText('1 review not added: its book is not in the Catalog.')).toBeTruthy();
    expect(screen.getByText('A very long title that does not fit on one line of a phone: this Work already has a Private Note')).toBeTruthy();
    const link = screen.getByRole<HTMLAnchorElement>('link', { name: 'Le Petit Prince & <friends>' });
    expect(link.getAttribute('href')).toBe('/check?mode=search&q=Le%20Petit%20Prince%20%26%20%3Cfriends%3E');
  });

  test('with no linked AT Protocol Account, reads the one typed', async () => {
    const server = fakeServer();
    const field = await screen.findByRole<HTMLInputElement>('textbox', { name: 'AT Protocol Account' });
    fireEvent.input(field, { target: { value: 'alice.example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read my BookHive library' }));
    await screen.findByText(/^4 books/);
    expect(server.read).toEqual(['alice.example.com']);
  });
});
