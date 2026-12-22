import { describe, expect, test } from 'vitest';
import { deleteGoal, goalCollection, goalOf, listGoals, saveGoal } from './goal';
import { memorySpace } from './memory-space.fake';
import { lexicons } from './records';

const now = new Date('2026-12-22T10:00:00.000Z');
const later = new Date('2026-12-23T08:00:00.000Z');

describe('Reading Goal records', () => {
  test('a goal is kept under its year and matches its lexicon', async () => {
    const { space, stored } = memorySpace();

    await saveGoal(space, 2026, 24, now);

    const [record] = stored(goalCollection);
    expect(record.rkey).toBe('2026');
    expect(() => lexicons.assertValidRecord(goalCollection, record.value)).not.toThrow();
    expect(goalOf((await listGoals(space)).records, 2026)).toEqual({ $type: goalCollection, year: 2026, books: 24, createdAt: now.toISOString(), updatedAt: now.toISOString() });
  });

  test('a changed goal keeps its first date and gets a new one', async () => {
    const { space } = memorySpace();
    await saveGoal(space, 2026, 24, now);
    const goals = (await listGoals(space)).records;

    await saveGoal(space, 2026, 30, later, goalOf(goals, 2026));

    expect(goalOf((await listGoals(space)).records, 2026)).toMatchObject({ books: 30, createdAt: now.toISOString(), updatedAt: later.toISOString() });
  });

  test('each year has its own goal, and clearing one leaves the other', async () => {
    const { space } = memorySpace();
    await saveGoal(space, 2025, 12, now);
    await saveGoal(space, 2026, 24, now);

    await deleteGoal(space, 2026);

    const goals = (await listGoals(space)).records;
    expect(goalOf(goals, 2026)).toBeUndefined();
    expect(goalOf(goals, 2025)?.books).toBe(12);
  });

  test.each([0, 2.5, 5001])('refuses a goal of %s books and writes nothing', async (books) => {
    const { space, stored } = memorySpace();

    await expect(saveGoal(space, 2026, books, now)).rejects.toThrow();
    expect(stored(goalCollection)).toEqual([]);
  });

  test('a record whose key is not its year is no goal', async () => {
    const { space } = memorySpace();
    await space.put(goalCollection, '2025', { $type: goalCollection, year: 2026, books: 5, createdAt: now.toISOString(), updatedAt: now.toISOString() });

    const goals = (await listGoals(space)).records;
    expect(goalOf(goals, 2026)).toBeUndefined();
    expect(goalOf(goals, 2025)).toBeUndefined();
  });
});
