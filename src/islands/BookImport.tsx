// "Import from BookHive" in Settings, a Preact island (ATO-196, ADR 0022
// "Import from other apps"). It reads the BookHive records of the linked AT
// Protocol Account or of one the reader types (src/lib/server/bookhive.ts),
// asks the Catalog for their ISBNs in small batches, shows how many it found,
// then sends the books to the source-neutral import (src/lib/server/book-import.ts).
// The BookHive records never change. Titles come from outside:
// Preact escapes them, and the Search link encodes them.
import { useEffect, useState } from 'preact/hooks';
import { t } from '../lib/i18n/i18n';
import type { ImportedBook } from '../lib/library/imported-book';
import type { BookImportReport } from '../lib/server/book-import';

type ReadError = 'NoAccount' | 'Unreachable' | 'TooLarge' | 'TooMany' | 'Failed';

export interface BookImportClient {
  // The handle of the linked AT Protocol Account, if any.
  linked(): Promise<string | undefined>;
  // An empty handle reads the linked AT Protocol Account.
  read(handle: string): Promise<{ books: ImportedBook[] } | { error: ReadError }>;
  // Rejects when the Catalog cannot answer for now.
  check(isbns: string[]): Promise<{ found: string[]; notFound: string[] }>;
  send(books: ImportedBook[]): Promise<BookImportReport>;
}

const post = (path: string, body: unknown) =>
  fetch(path, { method: 'POST', cache: 'no-store', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

const liveClient: BookImportClient = {
  linked: async () => {
    const session = (await (await fetch('/api/session', { cache: 'no-store', credentials: 'same-origin' })).json()) as { handle?: string; atproto?: boolean };
    return session.atproto ? (session.handle ?? '') : undefined;
  },
  read: async (handle) => {
    try {
      const response = await post('/api/account/bookhive', handle ? { handle } : {});
      const answer = (await response.json()) as { books: ImportedBook[] } | { error: ReadError };
      return response.ok || 'error' in answer ? answer : { error: 'Failed' };
    } catch {
      return { error: 'Failed' };
    }
  },
  check: async (isbns) => {
    const response = await post('/api/catalog/editions', { isbns });
    if (!response.ok) throw new Error(`Catalog answered ${response.status}`);
    const answer = (await response.json()) as { editions: { isbn: string }[]; notFound: string[] };
    return { found: answer.editions.map(({ isbn }) => isbn), notFound: answer.notFound };
  },
  send: async (books) => {
    const response = await post('/api/account/books', { books });
    if (!response.ok) throw new Error(`Import answered ${response.status}`);
    return (await response.json()) as BookImportReport;
  },
};

export default function BookImportIsland() {
  return <BookImport client={liveClient} batch={10} />;
}

const readProblem: Record<ReadError, () => string> = {
  NoAccount: () => t('bookhive.no-account'),
  Unreachable: () => t('bookhive.unreachable'),
  TooLarge: () => t('bookhive.too-large'),
  TooMany: () => t('bookhive.too-many'),
  Failed: () => t('bookhive.failed'),
};

export function BookImport({ client, batch }: { client: BookImportClient; batch: number }) {
  const [linked, setLinked] = useState<string | undefined | null>(null);
  const [handle, setHandle] = useState('');
  const [busy, setBusy] = useState(false);
  const [books, setBooks] = useState<ImportedBook[]>();
  const [found, setFound] = useState(new Set<string>());
  const [notFound, setNotFound] = useState(new Set<string>());
  const [progress, setProgress] = useState<string>();
  const [report, setReport] = useState<BookImportReport>();
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    client.linked().then(setLinked, () => setLinked(undefined));
  }, [client]);

  // Asks the Catalog for each ISBN it has not answered yet, `batch` at a time.
  async function check(list: ImportedBook[], known: Set<string>, unknown: Set<string>) {
    const isbns = [...new Set(list.flatMap(({ isbn }) => (isbn && !known.has(isbn) && !unknown.has(isbn) ? [isbn] : [])))];
    const nextFound = new Set(known);
    const nextNotFound = new Set(unknown);
    for (let at = 0; at < isbns.length; at += batch) {
      setProgress(t('bookhive.checking', at, isbns.length));
      try {
        const answer = await client.check(isbns.slice(at, at + batch));
        answer.found.forEach((isbn) => nextFound.add(isbn));
        answer.notFound.forEach((isbn) => nextNotFound.add(isbn));
      } catch {
        // Not checked: "Check again" asks once more.
      }
    }
    setFound(nextFound);
    setNotFound(nextNotFound);
    setProgress(undefined);
  }

  async function read() {
    setBusy(true);
    setProblem(undefined);
    setReport(undefined);
    setBooks(undefined);
    const answer = await client.read(handle.trim());
    if ('error' in answer) setProblem(readProblem[answer.error]());
    else {
      setBooks(answer.books);
      await check(answer.books, new Set(), new Set());
    }
    setBusy(false);
  }

  async function checkAgain(list: ImportedBook[]) {
    setBusy(true);
    await check(list, found, notFound);
    setBusy(false);
  }

  async function send(list: ImportedBook[]) {
    setBusy(true);
    setProblem(undefined);
    try {
      setReport(await client.send(list));
      setBooks(undefined);
    } catch {
      setProblem(t('bookhive.import-failed'));
    }
    setBusy(false);
  }

  const matched = books?.filter(({ isbn }) => isbn && found.has(isbn)).length ?? 0;
  const missing = books?.filter(({ isbn }) => !isbn || notFound.has(isbn)).length ?? 0;
  const unchecked = (books?.length ?? 0) - matched - missing;

  return (
    <>
      <div class="row">
        <div>
          <p class="row-label">{t('bookhive.title')}</p>
          <p class="row-hint">{t('bookhive.hint')}</p>
        </div>
      </div>
      <div class="row">
        <label class="visually-hidden" for="bookhive-account">
          {t('bookhive.account')}
        </label>
        <input
          class="field"
          id="bookhive-account"
          type="text"
          autocomplete="off"
          autocapitalize="none"
          spellcheck={false}
          maxLength={256}
          placeholder={linked || t('bookhive.account-placeholder')}
          value={handle}
          onInput={(event) => setHandle(event.currentTarget.value)}
        />
        <button class="button" type="button" disabled={linked === null || busy || (!linked && !handle.trim())} aria-busy={busy} onClick={() => void read()}>
          {t('bookhive.read')}
        </button>
      </div>
      <div class="import-report" role="status">
        {progress && <p class="row-hint">{progress}</p>}
        {books && !progress && (
          <>
            <p class="row-hint">{t('bookhive.preview', books.length, matched, missing, unchecked)}</p>
            <div class="row">
              {unchecked > 0 && (
                <button class="button" type="button" disabled={busy} onClick={() => void checkAgain(books)}>
                  {t('bookhive.check-again')}
                </button>
              )}
              <button class="button" type="button" disabled={busy || books.length === 0} onClick={() => void send(books)}>
                {t('bookhive.import')}
              </button>
            </div>
          </>
        )}
        {report && <Report report={report} />}
      </div>
      {problem && (
        <p class="row-error" role="alert">
          {problem}
        </p>
      )}
    </>
  );
}

function Report({ report }: { report: BookImportReport }) {
  return (
    <>
      <p class="row-hint">{t('bookhive.counts', report.added, report.replaced, report.kept)}</p>
      {report.copies > 0 && <p class="row-hint">{t('bookhive.copies', report.copies)}</p>}
      {report.notes > 0 && <p class="row-hint">{t('bookhive.notes', report.notes)}</p>}
      {report.notesNotMatched > 0 && <p class="row-hint">{t('bookhive.notes-not-matched', report.notesNotMatched)}</p>}
      {report.notesLeftOut.length > 0 && (
        <>
          <p class="row-label">{t('bookhive.notes-left-out')}</p>
          <ul class="row-hint">
            {report.notesLeftOut.map(({ title, reason }, at) => (
              <li key={at}>{t('bookhive.note-left-out', title, reason)}</li>
            ))}
          </ul>
        </>
      )}
      {report.duplicates.length > 0 && (
        <>
          <p class="row-label">{t('bookhive.duplicates')}</p>
          <ul class="row-hint">
            {report.duplicates.map((title, at) => (
              <li key={at}>{title}</li>
            ))}
          </ul>
        </>
      )}
      {report.notMatched.length > 0 && (
        <>
          <p class="row-label">{t('bookhive.not-matched')}</p>
          <ul class="row-hint">
            {report.notMatched.map(({ title }, at) => (
              <li key={at}>
                <a href={`/check?mode=search&q=${encodeURIComponent(title)}`}>{title}</a>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
