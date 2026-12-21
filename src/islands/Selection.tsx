// Bulk select (CORE-109), shared by the Library and the Series page: one row
// of icons at the bottom, Done, the count and Select all, then three actions
// (Label, Reading Status, Move to Series), and "Owned" on the Series page. Each action ends with one toast
// with Undo. The rules are in src/lib/library/bulk.ts; Move to Series is the
// Series Correction sheet (src/islands/SeriesCorrection.tsx).
import type { ComponentChildren } from 'preact';
import { useRef, useState } from 'preact/hooks';
import type { Edition } from '../lib/catalog/catalog';
import { correctEdition, findSeries, uncorrectEdition } from '../lib/catalog/client';
import { refreshCorrected } from '../lib/catalog/device';
import { reportNetwork, reportWaiting } from '../lib/connection';
import { pageLanguage, t } from '../lib/i18n/i18n';
import { addLabelBulk, moveUndo, ownedBulk, removeLabelBulk, statusBulk, writeAll, type Bulk, type Picked } from '../lib/library/bulk';
import { copyCollection } from '../lib/library/copy';
import { labelsAtoZ, listLabels, type Label } from '../lib/library/label';
import { savedText, sendWhenOnline } from '../lib/library/library';
import type { Library } from '../lib/library/model';
import { statuses, type Status } from '../lib/library/reading-status';
import type { Saved } from '../lib/library/records';
import { newRecordKey, spaceErrorMessage, type Space, type WriteState } from '../lib/space/queued-store';
import { toast } from '../lib/toast';
import { SeriesCorrection, type Sources as CorrectionSources } from './SeriesCorrection';

// What the bar asks besides the reader's records: the Catalog (Move to Series).
export interface SelectionSources {
  correction: CorrectionSources;
  // After a Series Correction: this device asks the Catalog again (refreshCorrected).
  refresh(isbn: string): Promise<void>;
}

export const liveSelection: SelectionSources = {
  correction: { find: findSeries, correct: correctEdition, uncorrect: uncorrectEdition },
  refresh: refreshCorrected,
};

// A picked book, with its Catalog Edition when the Catalog knows it (Move to Series needs it).
export type PickedBook = Picked & { edition?: Edition };

export interface SelectionBarProps {
  picked: PickedBook[];
  onAll: () => void;
  onDone: () => void;
  space: Space;
  library: Library;
  // A save is done: the screen reads the Library again. `moved`: the Editions
  // the Catalog now gives after Move to Series.
  onSaved: (moved?: Edition[]) => Promise<void> | void;
  sources: SelectionSources;
  // The Series page: "Owned" adds a Copy of each picked Volume not owned yet.
  owned?: boolean;
}

type Sheet = 'label' | 'status';

export function SelectionBar({ picked, onAll, onDone, space, library, onSaved, sources, owned = false }: SelectionBarProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [sheet, setSheet] = useState<Sheet>();
  const [labels, setLabels] = useState<Saved<Label>[]>([]);
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const closeWaiting = useRef<() => void>(() => undefined);
  const works = picked.map(({ work }) => work);
  const count = picked.length;

  function open(chosen: Sheet) {
    setSheet(chosen);
    setProblem(undefined);
    setTyped('');
    if (chosen === 'label')
      void listLabels(space).then(
        ({ records }) => setLabels(records),
        () => setLabels([]),
      );
    dialog.current?.showModal();
  }

  function close() {
    dialog.current?.close();
  }

  // One action at a time; the screen shows what is saved once it is done.
  async function busyWith(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try {
      await task();
    } catch (error) {
      toast(spaceErrorMessage(error), { error: true });
    } finally {
      await onSaved();
      setBusy(false);
    }
  }

  // The records of a bulk action, then one toast: what it did, or that it
  // waits on this device; Undo writes the records back.
  function save(bulk: Bulk, done: string) {
    close();
    if (bulk.writes.length === 0) return void toast(t('select.unchanged'));
    void busyWith(async () => {
      const state = await writeAll(space, bulk.writes);
      await tell(state, done, () => void busyWith(async () => tell(await writeAll(space, bulk.undo), t('select.undone'))));
    });
  }

  async function tell(state: WriteState, done: string, undo?: () => void) {
    closeWaiting.current();
    const text = state === 'sent' ? done : await savedText(space, state);
    const shown = toast(text, { error: state === 'refused', ...(undo && state !== 'refused' ? { action: { label: t('common.undo'), run: undo } } : {}) });
    if (state !== 'waiting') return;
    closeWaiting.current = shown;
    if (sending.current) return;
    sending.current = true;
    sendWhenOnline(
      space,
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

  function markOwned() {
    const bulk = ownedBulk(picked, library, new Date(), newRecordKey);
    save(bulk, t('select.owned-saved', bulk.writes.filter(({ collection }) => collection === copyCollection).length));
  }

  // The typed name, or the name of a Label of the list; an existing Label keeps its own spelling.
  function addLabel(name: string) {
    const bulk = addLabelBulk(name, works, labels, new Date(), pageLanguage(), newRecordKey);
    if ('problem' in bulk) return setProblem(t(`labels.name-${bulk.problem}`));
    save(bulk, t('select.label-added', (bulk.writes[0].value as Label).name, count));
  }

  function setStatus(status: Status) {
    save(statusBulk(picked, status, library, new Date()), t('select.status-saved', t(`status.${status}`), count));
  }

  // The Catalog took these Corrections (all, or those before a refusal): Undo
  // sends back to the sources the ones that had none before (moveUndo).
  function moved(found: Edition[], editions: Edition[]) {
    for (const { isbn } of found) void sources.refresh(isbn);
    const back = moveUndo(editions.filter(({ isbn }) => found.some((each) => each.isbn === isbn)));
    const undo = () =>
      void busyWith(async () => {
        const restored: Edition[] = [];
        for (const isbn of back) {
          const answer = await sources.correction.uncorrect(isbn);
          if (!('found' in answer)) return void toast(t('correction.failed'), { error: true });
          restored.push(answer.found);
          void sources.refresh(isbn);
        }
        await onSaved(restored);
        toast(t('select.undone'));
      });
    toast(t('select.moved', found.length), back.length > 0 ? { action: { label: t('common.undo'), run: undo } } : {});
    void onSaved(found);
  }

  const editions = picked.flatMap(({ edition }) => edition ?? []);
  const none = count === 0 || busy;
  const { carried, others } = labelGroups(labelsAtoZ(labels, pageLanguage()), works);

  // One row of icons, each named for screen readers and as a tooltip.
  const action = (label: string, icon: ComponentChildren, onClick: () => void, { sheetOpens = true, off = none } = {}) => (
    <button class="selection-action" type="button" aria-label={label} title={label} aria-haspopup={sheetOpens ? 'dialog' : undefined} disabled={off} onClick={onClick}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        {icon}
      </svg>
    </button>
  );

  return (
    <div class="selection-bar card card-raised" role="toolbar" aria-label={t('select.bar')}>
      <button class="selection-action" type="button" aria-label={t('select.done')} title={t('select.done')} onClick={onDone}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          {icons.done}
        </svg>
      </button>
      {/* The number alone on the screen; its words for screen readers. */}
      <p class="selection-count" aria-live="polite">
        <span aria-hidden="true">{count}</span>
        <span class="visually-hidden">{t('select.count', count)}</span>
      </p>
      <button class="selection-action" type="button" aria-label={t('select.all')} title={t('select.all')} onClick={onAll}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          {icons.all}
        </svg>
      </button>
      <span class="selection-actions">
        {owned && action(t('select.owned'), icons.owned, markOwned, { sheetOpens: false })}
        {action(t('select.label'), icons.label, () => open('label'))}
        {action(t('select.status'), icons.status, () => open('status'))}
        {editions.length > 0 && !busy ? (
          // A new set of books starts the sheet again.
          <SeriesCorrection
            key={editions.map(({ isbn }) => isbn).join(' ')}
            editions={editions}
            button={(openSheet) => action(t('select.move'), icons.move, openSheet)}
            onCorrected={(found) => moved(found, editions)}
            sources={sources.correction}
          />
        ) : (
          // No Catalog Edition among the picked books: nothing to move.
          action(t('select.move'), icons.move, () => undefined, { off: true })
        )}
      </span>

      {/* A tap on the backdrop closes it, as Escape does. */}
      <dialog
        ref={dialog}
        class="correction-sheet"
        aria-labelledby="selection-sheet-title"
        onClose={() => setSheet(undefined)}
        onClick={(event) => event.target === event.currentTarget && event.currentTarget.close()}
      >
        <div class="correction-body">
          <div class="correction-head">
            <h2 class="correction-title" id="selection-sheet-title">
              {sheet === 'label' ? t('select.label-title', count) : t('select.status-title', count)}
            </h2>
            <button class="button button-quiet" type="button" onClick={close}>
              {t('common.close')}
            </button>
          </div>

          {sheet === 'label' && (
            <>
              <form
                class="correction-row"
                onSubmit={(event) => {
                  event.preventDefault();
                  addLabel(typed);
                }}
                noValidate
              >
                <label class="correction-field">
                  <span class="label">{t('labels.new')}</span>
                  <input
                    class="field"
                    maxLength={64}
                    autoComplete="off"
                    value={typed}
                    aria-invalid={problem ? 'true' : undefined}
                    onInput={(event) => setTyped(event.currentTarget.value)}
                  />
                </label>
                <button class="button" type="submit">
                  {t('labels.add')}
                </button>
              </form>
              <p class="hint" data-error={problem ? '' : undefined} aria-live="polite">
                {problem}
              </p>
              {labels.length > 0 && (
                <ul class="correction-list" aria-label={t('labels.yours')}>
                  {[...carried, ...others].map((label) => (
                    <li key={label.rkey} class="selection-label">
                      <span>{label.value.name}</span>
                      <span class="selection-label-actions">
                        <button class="button button-quiet" type="button" aria-label={t('select.label-add', label.value.name)} onClick={() => addLabel(label.value.name)}>
                          {t('labels.add')}
                        </button>
                        {carried.includes(label) && (
                          <button
                            class="button button-quiet"
                            type="button"
                            aria-label={t('select.label-remove', label.value.name)}
                            onClick={() => save(removeLabelBulk(label, works), t('select.label-removed', label.value.name, count))}
                          >
                            {t('select.remove')}
                          </button>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}

          {sheet === 'status' && (
            <div class="correction-actions selection-choices">
              {statuses.map((status) => (
                <button key={status} class="button" type="button" onClick={() => setStatus(status)}>
                  {t(`status.${status}`)}
                </button>
              ))}
            </div>
          )}
        </div>
      </dialog>
    </div>
  );
}

// The Labels some picked Work carries (they offer Remove), then the others.
function labelGroups(labels: Saved<Label>[], works: string[]): { carried: Saved<Label>[]; others: Saved<Label>[] } {
  const carried = labels.filter(({ value }) => value.works.some((work) => works.includes(work)));
  return { carried, others: labels.filter((label) => !carried.includes(label)) };
}

// Lucide icons: x, check-check, book-check, tag, book-open, lock, folder-input.
const icons = {
  done: <path d="M18 6 6 18M6 6l12 12" />,
  all: (
    <>
      <path d="M18 6 7 17l-5-5" />
      <path d="m22 10-7.5 7.5L13 16" />
    </>
  ),
  owned: (
    <>
      <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20" />
      <path d="m9 9.5 2 2 4-4" />
    </>
  ),
  label: (
    <>
      <path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z" />
      <circle cx="7.5" cy="7.5" r=".5" fill="currentColor" />
    </>
  ),
  status: (
    <>
      <path d="M12 5v16" />
      <path d="M20.001 19A2 2 0 0 0 22 17V5a2 2 0 0 0-1.999-2L16 3.002A5 5 0 0 0 12 5a5 5 0 0 0-4-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 1.999 2H8a5 5 0 0 1 4 2 5 5 0 0 1 4-2z" />
    </>
  ),
  move: (
    <>
      <path d="M2 9V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-1" />
      <path d="M2 13h10" />
      <path d="m9 16 3-3-3-3" />
    </>
  ),
};
