// `app.atomes.note`: the Private Note of a Work (ADR 0010, amendment ATO-238).
// Keyed by the Work, as the Reading Status is, so two devices write one record.
// An empty text deletes it. Never Shared: it has no collection in
// `publishedCollections`, and no Profile reads it.
import type { Space, WriteState } from '../space/queued-store';
import { listRecords, putRecord, type Saved } from './records';

export const noteCollection = 'app.atomes.note';

export interface Note {
  work: string;
  // An Edition of the Work, so the note follows it when the Catalog drops the Work.
  isbn: string;
  text: string;
  createdAt: string;
  updatedAt: string;
}

// `before`: the note of the Work, when it has one, so it keeps its first date.
// A text of spaces only deletes the note. Throws, and writes nothing, for a
// text the lexicon refuses (over 10,000 characters).
export function saveNote(space: Space, work: string, isbn: string, text: string, now: Date, before?: Note): Promise<WriteState> {
  const kept = text.trim();
  if (kept === '') return space.delete(noteCollection, work);
  const at = now.toISOString();
  return putRecord(space, noteCollection, work, { work, isbn, text: kept, createdAt: before?.createdAt ?? at, updatedAt: at });
}

export function listNotes(space: Space) {
  return listRecords<Note>(space, noteCollection);
}

// The note of a Work: the record under its key, when it names the same Work.
export function noteOf(notes: Saved<Note>[], work: string): Note | undefined {
  return notes.find(({ rkey, value }) => rkey === work && value.work === work)?.value;
}
