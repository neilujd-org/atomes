// `app.atomes.goal`: the Reading Goal of one year (ADR 0010, amendment
// 2026-12-22; ADR 0019). Keyed by the year, so two devices that set the goal
// of a year offline write one record. Clearing the goal deletes it. Never
// Shared: it has no collection in `publishedCollections`.
import type { Space, WriteState } from '../space/queued-store';
import { listRecords, putRecord, type Saved } from './records';

export const goalCollection = 'app.atomes.goal';

export interface Goal {
  year: number;
  // The reads with a finish day in the year the reader wants.
  books: number;
  createdAt: string;
  updatedAt: string;
}

// `before`: the goal of the year, when it has one, so it keeps its first date.
// Throws, and writes nothing, for a number the lexicon refuses.
export function saveGoal(space: Space, year: number, books: number, now: Date, before?: Goal): Promise<WriteState> {
  const at = now.toISOString();
  return putRecord(space, goalCollection, String(year), { year, books, createdAt: before?.createdAt ?? at, updatedAt: at });
}

export function deleteGoal(space: Space, year: number): Promise<WriteState> {
  return space.delete(goalCollection, String(year));
}

export function listGoals(space: Space) {
  return listRecords<Goal>(space, goalCollection);
}

// The goal of a year: the record under its key, when it names the same year.
export function goalOf(goals: Saved<Goal>[], year: number): Goal | undefined {
  return goals.find(({ rkey, value }) => rkey === String(year) && value.year === year)?.value;
}
