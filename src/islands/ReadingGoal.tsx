// The Reading Goal of the year shown on Statistics (ATO-200, ADR 0019): the
// goal, a bar, and the count against the plan line (stats.ts, goalProgress).
// With no goal, one quiet button to set one. The goal is a Library record
// (goal.ts), so it is saved on the device first and works offline.
import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../lib/i18n/i18n';
import type { GoalProgress } from '../lib/library/stats';

export const mostBooks = 5000;

interface ReadingGoalProps {
  year: number;
  progress: GoalProgress | null;
  // Undefined books: clear the goal. Resolves once the screen shows the save.
  save: (books: number | undefined) => Promise<void>;
}

export function ReadingGoal({ year, progress, save }: ReadingGoalProps) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState(false);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) field.current?.focus();
  }, [editing]);

  async function done(books: number | undefined) {
    setSaving(true);
    try {
      await save(books);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  }

  function submit(event: Event) {
    event.preventDefault();
    const books = Number(field.current?.value);
    if (!Number.isInteger(books) || books < 1 || books > mostBooks) {
      setProblem(true);
      return;
    }
    void done(books);
  }

  if (editing) {
    return (
      <form class="card stats-goal" onSubmit={submit} noValidate>
        <label class="stats-goal-label" for="stats-goal-books">
          {t('stats.goal.books-in', String(year))}
        </label>
        <input
          ref={field}
          id="stats-goal-books"
          class="field stats-goal-field"
          type="number"
          inputMode="numeric"
          min={1}
          max={mostBooks}
          step={1}
          defaultValue={progress ? String(progress.books) : ''}
          aria-invalid={problem}
          aria-describedby={problem ? 'stats-goal-problem' : undefined}
          onInput={() => setProblem(false)}
        />
        {problem && (
          <p class="row-error" id="stats-goal-problem" role="alert">
            {t('stats.goal.problem', mostBooks)}
          </p>
        )}
        <div class="stats-goal-actions">
          <button class="button" type="submit" disabled={saving}>
            {t('stats.goal.save')}
          </button>
          <button class="button button-quiet" type="button" disabled={saving} onClick={() => setEditing(false)}>
            {t('stats.goal.cancel')}
          </button>
          {progress && (
            <button class="button button-quiet button-danger stats-goal-clear" type="button" disabled={saving} onClick={() => void done(undefined)}>
              {t('stats.goal.clear')}
            </button>
          )}
        </div>
      </form>
    );
  }

  if (!progress) {
    return (
      <button class="button button-quiet stats-goal-set" type="button" onClick={() => setEditing(true)}>
        {t('stats.goal.set')}
      </button>
    );
  }

  const { books, read, reached, ahead } = progress;
  return (
    <section class="card stats-goal" aria-labelledby="stats-goal">
      <div class="stats-goal-head">
        <h2 class="small-heading" id="stats-goal">
          {t('stats.goal.title', books)}
        </h2>
        <button class="button button-quiet" type="button" onClick={() => setEditing(true)}>
          {t('stats.goal.change')}
        </button>
      </div>
      {/* The bar stops at full: a goal passed is reached. */}
      <progress class="stats-goal-bar" max={books} value={Math.min(read, books)} aria-labelledby="stats-goal" />
      <p class="stats-goal-line">{t('stats.goal.line', read, books, reached, ahead)}</p>
    </section>
  );
}
