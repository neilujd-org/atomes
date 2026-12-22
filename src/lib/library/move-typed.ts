// A typed book moves to its Catalog Work (ATO-35, ADR 0010, amendment
// 2026-12-22). Quick Add saves a book the Catalog does not know on the Work
// `isbn:<isbn>`; when the Catalog learns the ISBN later, the reader taps "Use
// the Catalog details" on the Book page, and its records move to the Work the
// Catalog gives. Pure, except `saveMove`: the Book page saves the plan with it.
import type { Space, WriteState } from '../space/queued-store';
import { copyCollection, type Copy } from './copy';
import { isEditionWork } from './ids';
import { labelCollection, type Label } from './label';
import { worstState } from './library';
import { readingStatusOf, type Editions, type Library } from './model';
import { readingStatusCollection, type ReadingStatus } from './reading-status';
import { joinReads } from './reads';
import { putRecord, type Saved } from './records';

// The Catalog Work of a typed book, or undefined when there is nothing to
// move: not an `isbn:` Work, no Catalog answer, or the Catalog gives the same Work.
export function catalogWorkOf(work: string, editions: Editions): string | undefined {
  if (!isEditionWork(work)) return undefined;
  const id = editions.get(work.slice('isbn:'.length))?.work.id;
  return id !== undefined && id !== work ? id : undefined;
}

// What the move saves, in this order, so that a stop in the middle loses
// nothing and the next tap finishes it: the Labels, the Reading Status on
// the Catalog Work, the Copies, then the delete of the Reading Status of the
// `isbn:` Work. A record already right is left out: a second run saves nothing.
export interface Move {
  readingStatus: ReadingStatus | undefined;
  // Same record keys, so Loans keep their Copy.
  copies: Saved<Copy>[];
  labels: Saved<Label>[];
  deleteStatus: boolean;
}

export function planMove(from: string, to: string, library: Library, labels: Saved<Label>[]): Move {
  // `from` becomes `to`, once.
  const moved = (works: string[]) => [...new Set(works.map((work) => (work === from ? to : work)))];
  const moving = <T extends { works: string[] }>(records: Saved<T>[]) =>
    records.flatMap(({ rkey, value }) => (value.works.includes(from) ? [{ rkey, value: { ...value, works: moved(value.works) } }] : []));

  const old = readingStatusOf(from, library);
  const there = readingStatusOf(to, library);
  let readingStatus: ReadingStatus | undefined;
  if (old) {
    const arriving = { ...old, work: to };
    // The newer stays, and the reads of the older join it (as the import and the repair of shared Works do).
    // ATO-234 replaces joinReads: the join must keep its rating.
    const next = !there ? arriving : there.updatedAt < old.updatedAt ? joinReads(arriving, there) : joinReads(there, arriving);
    readingStatus = next === there ? undefined : next;
  }
  return { readingStatus, copies: moving(library.copies), labels: moving(labels), deleteStatus: old !== undefined };
}

// Saves the plan through the write queue. Offline, each write waits on this
// device (ADR 0002). The Labels go first: a Hidden Label hides the Works it
// names, so it names the Catalog Work before a record there can show. The
// move goes on only once every Label is on the server: a refused or waiting
// Label write (a waiting one can still be refused) moves nothing yet, also
// one that an earlier tap left in the queue. A refused write later (the record changed
// on another device) stops the move before the delete: the Reading Status of
// the `isbn:` Work stays, and the next tap plans again from the records.
export async function saveMove(space: Space, from: string, move: Move): Promise<WriteState | undefined> {
  const states: WriteState[] = [];
  for (const { rkey, value } of move.labels) states.push(await putRecord(space, labelCollection, rkey, value));
  if (states.some((state) => state !== 'sent')) return worstState(states);
  if ((await space.pending()).some((write) => write.collection === labelCollection && write.refused === undefined)) return 'waiting';
  if (move.readingStatus) states.push(await putRecord(space, readingStatusCollection, move.readingStatus.work, move.readingStatus));
  for (const { rkey, value } of move.copies) states.push(await putRecord(space, copyCollection, rkey, value));
  if (move.deleteStatus && !states.includes('refused')) states.push(await space.delete(readingStatusCollection, from));
  return states.length > 0 ? worstState(states) : undefined;
}
