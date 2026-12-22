// `app.atomes.readingStatus`: where the reader stands with a Work (ADR 0004, ADR 0010).
// The record key is the Work identifier, so a Work has one Reading Status:
// saving again replaces it. No record means unread.
import type { Space, WriteState } from '../space/queued-store';
import { isIsbn13, isWorkId } from './ids';
import { listRecords, putRecord } from './records';
import type { Read } from './reads';
import { statuses, type Status } from './statuses';

export const readingStatusCollection = 'app.atomes.readingStatus';

export { statuses, type Status };

export interface ReadingStatus {
  work: string;
  // The Edition read or being read.
  isbn: string;
  status: Status;
  // Calendar days, as `YYYY-MM-DDT00:00:00.000Z` (day.ts, ADR 0019).
  startedAt?: string;
  finishedAt?: string;
  // The reads before the current one, of a reader who read the Work again
  // (ATO-235). Absent on a record with none, as on every record saved before.
  earlierReads?: Read[];
  // 5 stars with halves, as a whole number from 1 to 10 (ATO-234). Absent: no rating.
  rating?: number;
  updatedAt: string;
}

export async function saveReadingStatus(space: Space, readingStatus: ReadingStatus): Promise<WriteState> {
  if (!isWorkId(readingStatus.work)) throw new Error(`Not a Work identifier: ${readingStatus.work}`);
  if (!isIsbn13(readingStatus.isbn)) throw new Error(`Not an ISBN-13: ${readingStatus.isbn}`);
  // The lexicon leaves `status` open (knownValues) so it can grow; this app writes only these.
  if (!statuses.includes(readingStatus.status)) throw new Error(`Not a Reading Status: ${readingStatus.status}`);
  return putRecord(space, readingStatusCollection, readingStatus.work, readingStatus);
}

export function listReadingStatuses(space: Space) {
  return listRecords<ReadingStatus>(space, readingStatusCollection);
}
