// "My note" on the Book page, a Preact island (ADR 0014): the Private Note of
// this Work (ADR 0010, amendment ATO-238). Plain text, shown as text, never as
// HTML. Saved in the reader's Library store and never Shared: no Profile reads
// it. The rules are in src/lib/library/note.ts; this file only renders and saves.
import { useEffect, useRef, useState } from 'preact/hooks';
import { openOwnSpace } from '../lib/auth/server-client';
import { reportNetwork, reportWaiting } from '../lib/connection';
import { t } from '../lib/i18n/i18n';
import { isEditionWork, isWorkId } from '../lib/library/ids';
import { loadLibrary, savedText, sendWhenOnline, waitingCount } from '../lib/library/library';
import { bookIsbns } from '../lib/library/model';
import { listNotes, noteOf, saveNote, type Note } from '../lib/library/note';
import { longestNote, noteLength } from '../lib/library/note-join';
import { isNetworkFailure } from '../lib/network';
import { freshListing } from '../lib/space/fresh-listing';
import { spaceErrorMessage, type Space, type WriteState } from '../lib/space/queued-store';
import { toast } from '../lib/toast';

export interface Sources {
  // Undefined when signed out.
  open(): Promise<Space | undefined>;
  // An Edition of the Work, which the note keeps so it can follow the Work; undefined when none is known.
  isbn(work: string, own: Space): Promise<string | undefined>;
}

const live: Sources = {
  open: async () => (await openOwnSpace())?.space,
  isbn: async (work, own) => {
    const asked = new URLSearchParams(location.search).get('isbn');
    if (asked) return asked;
    if (isEditionWork(work)) return work.slice('isbn:'.length);
    const { library } = await loadLibrary(own, () => undefined);
    return bookIsbns(work, library)[0];
  },
};

// `?work=<Catalog identifier>`, as the Book page reads it.
export default function BookNoteIsland() {
  return <BookNote work={new URLSearchParams(location.search).get('work') ?? ''} sources={live} />;
}

type Change = (own: Space) => Promise<WriteState>;

export function BookNote({ work, sources }: { work: string; sources: Sources }) {
  // Undefined until read; null when the Work has no note.
  const [note, setNote] = useState<Note | null>();
  const [isbn, setIsbn] = useState<string>();
  const [saving, setSaving] = useState(false);
  // The text in the field while the reader writes; undefined when the field is closed.
  const [typed, setTyped] = useState<string>();
  const field = useRef<HTMLTextAreaElement>(null);

  const space = useRef<Space | undefined>(undefined);
  const listing = useRef<{ refresh: () => Promise<void> } | undefined>(undefined);
  const sending = useRef(false);
  const closeWaiting = useRef<() => void>(() => undefined);

  useEffect(() => {
    function fail(error: unknown) {
      if (isNetworkFailure(error)) reportNetwork(false);
      else toast(spaceErrorMessage(error), { error: true });
    }

    async function start() {
      if (!isWorkId(work)) return;
      const own = await sources.open();
      if (!own) return;
      space.current = own;
      sources.isbn(work, own).then(setIsbn, () => undefined);
      listing.current = freshListing(
        async () => ({ ...(await listNotes(own)), waiting: await waitingCount(own) }),
        (read) => {
          reportNetwork(!read.stale);
          reportWaiting(read.waiting);
          setNote(noteOf(read.records, work) ?? null);
        },
        fail,
      );
      await listing.current.refresh();
    }

    start().catch(fail);
  }, [work, sources]);

  const writing = typed !== undefined;
  useEffect(() => {
    if (writing) field.current?.focus();
  }, [writing]);

  async function save(change: Change, undo?: Change): Promise<boolean> {
    const own = space.current;
    if (!own || saving) return false;
    setSaving(true);
    try {
      const state = await change(own);
      closeWaiting.current();
      const refused = state === 'refused';
      const close = toast(await savedText(own, state), {
        error: refused,
        action: undo && !refused ? { label: t('common.undo'), run: () => void save(undo) } : undefined,
      });
      if (state === 'waiting') {
        closeWaiting.current = close;
        sendLater(own);
      }
      return !refused;
    } catch (error) {
      toast(spaceErrorMessage(error), { error: true });
      return false;
    } finally {
      await listing.current?.refresh();
      setSaving(false);
    }
  }

  function sendLater(own: Space) {
    if (sending.current) return;
    sending.current = true;
    sendWhenOnline(
      own,
      () => {
        sending.current = false;
        reportNetwork(true);
        reportWaiting(0);
        closeWaiting.current();
        toast(t('saved.sent'));
      },
      (error) => toast(spaceErrorMessage(error), { error: true }),
    );
  }

  // Nothing until the note is read: the Book page shows its own skeleton.
  if (note === undefined) return null;
  // The Edition the note keeps: the one it has, else one the page knows.
  const edition = note?.isbn ?? isbn;

  const length = typed === undefined ? 0 : noteLength(typed);
  const tooLong = length > longestNote;

  function submit(event: Event) {
    event.preventDefault();
    if (typed === undefined || tooLong || !edition) return;
    const before = note ?? undefined;
    void save((own) => saveNote(own, work, edition, typed, new Date(), before)).then((saved) => {
      if (saved) setTyped(undefined);
    });
  }

  function remove() {
    if (!note) return;
    const before = note;
    void save(
      (own) => saveNote(own, work, before.isbn, '', new Date()),
      (own) => saveNote(own, work, before.isbn, before.text, new Date(), before),
    );
  }

  if (writing) {
    return (
      <form class="note" onSubmit={submit} noValidate>
        <textarea
          ref={field}
          class="field note-field"
          rows={5}
          value={typed}
          aria-label={t('note.title')}
          aria-invalid={tooLong ? 'true' : undefined}
          aria-describedby="note-hint"
          onInput={(event) => setTyped(event.currentTarget.value)}
        />
        <p class="note-hint" id="note-hint" data-error={tooLong ? '' : undefined}>
          {tooLong ? t('note.too-long', length - longestNote) : t('note.private')}
        </p>
        <div class="note-row">
          <button class="button" type="submit" disabled={saving || tooLong || !edition}>
            {t('note.save')}
          </button>
          <button class="button button-quiet" type="button" onClick={() => setTyped(undefined)}>
            {t('labels.cancel')}
          </button>
        </div>
      </form>
    );
  }

  if (!note) {
    return (
      <div class="note">
        <p class="note-hint">{t('note.private')}</p>
        <div class="note-row">
          <button class="button" type="button" disabled={saving || !edition} onClick={() => setTyped('')}>
            {t('note.write')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div class="note">
      <p class="note-text">{note.text}</p>
      <p class="note-hint">{t('note.private')}</p>
      <div class="note-row">
        <button class="button" type="button" disabled={saving} onClick={() => setTyped(note.text)}>
          {t('note.change')}
        </button>
        <button class="button button-quiet button-danger" type="button" disabled={saving} onClick={remove}>
          {t('note.remove')}
        </button>
      </div>
    </div>
  );
}
