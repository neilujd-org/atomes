// The Labels section of the Book page, a Preact island (ADR 0014): the Labels
// this Work carries, the ones it gets from its Series (removed on the Series
// page only, src/islands/SeriesLabels.tsx), the reader's others to add in one tap, a "+ Label" chip
// that opens the field for a new one, and where every Label is renamed or deleted. Labels are saved in the
// reader's Library store and never leave it: Label names never show on a Profile.
// The rules are in src/lib/library/label.ts; this
// file only renders and saves.
import { useEffect, useRef, useState } from 'preact/hooks';
import { openOwnSpace } from '../lib/auth/server-client';
import { reportNetwork, reportWaiting } from '../lib/connection';
import { lookupEditions } from '../lib/catalog/client';
import { pageLanguage, t } from '../lib/i18n/i18n';
import { isWorkId } from '../lib/library/ids';
import { attach, deleteLabel, detach, labelFor, listLabels, renamed, saveLabel, workLabels, type Label, type SeriesIds } from '../lib/library/label';
import { loadLibrary, savedText, sendWhenOnline, waitingCount } from '../lib/library/library';
import { bookIsbns, workEdition } from '../lib/library/model';
import type { Saved } from '../lib/library/records';
import { isNetworkFailure } from '../lib/network';
import { freshListing } from '../lib/space/fresh-listing';
import { spaceErrorMessage, type Space, type WriteState } from '../lib/space/queued-store';
import { toast } from '../lib/toast';

export interface Sources {
  // Undefined when signed out.
  open(): Promise<Space | undefined>;
  // The Series of the Work, as the Catalog knows it from the reader's Edition; null when it cannot say.
  series(work: string, own: Space): Promise<SeriesIds | null>;
}

const live: Sources = {
  open: async () => (await openOwnSpace())?.space,
  series: async (work, own) => {
    const { library } = await loadLibrary(own, () => undefined);
    return workEdition(work, library, await lookupEditions(bookIsbns(work, library)))?.series ?? null;
  },
};

// `?work=<Catalog identifier>`, as the Book page reads it.
export default function BookLabelsIsland() {
  return <BookLabels work={new URLSearchParams(location.search).get('work') ?? ''} sources={live} />;
}

// As the lexicon: 64 UTF-16 units are never more than its 64 graphemes.
const nameLength = 64;

type Change = (own: Space) => Promise<WriteState>;
type Save = (change: Change) => void;

export function BookLabels({ work, sources }: { work: string; sources: Sources }) {
  const [labels, setLabels] = useState<Saved<Label>[]>();
  const [series, setSeries] = useState<SeriesIds | null>(null);
  const [saving, setSaving] = useState(false);
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState<string>();
  // The New Label field, open from the "+ Label" chip.
  const [adding, setAdding] = useState(false);
  const field = useRef<HTMLInputElement>(null);

  const space = useRef<Space | undefined>(undefined);
  const listing = useRef<{ refresh: () => Promise<void> } | undefined>(undefined);
  const sending = useRef(false);
  // The toast of a change still waiting for the network; replaced when it is sent.
  const closeWaiting = useRef<() => void>(() => undefined);

  useEffect(() => {
    // No network: the connection status says it, and the listing tries again.
    function fail(error: unknown) {
      if (isNetworkFailure(error)) reportNetwork(false);
      else toast(spaceErrorMessage(error), { error: true });
    }

    async function start() {
      // A link to no book: the Book page says so.
      if (!isWorkId(work)) return;
      const own = await sources.open();
      // No session: the gate (AppShell) is sending the visitor to the sign-in screen.
      if (!own) return;
      space.current = own;
      // Offline or unknown to the Catalog: the Work shows its own Labels only.
      sources.series(work, own).then(setSeries, () => undefined);
      listing.current = freshListing(
        async () => ({ ...(await listLabels(own)), waiting: await waitingCount(own) }),
        (read) => {
          reportNetwork(!read.stale);
          reportWaiting(read.waiting);
          setLabels(read.records);
        },
        fail,
      );
      await listing.current.refresh();
    }

    start().catch(fail);
  }, [work, sources]);

  useEffect(() => {
    if (adding) field.current?.focus();
  }, [adding]);

  // One change at a time; the section shows what is saved once it is done.
  const save: Save = (change) => void saveNow(change);

  async function saveNow(change: Change) {
    const own = space.current;
    if (!own || saving) return;
    setSaving(true);
    try {
      const state = await change(own);
      closeWaiting.current();
      const close = toast(await savedText(own, state), { error: state === 'refused' });
      if (state === 'waiting') {
        closeWaiting.current = close;
        sendLater(own);
      }
    } catch (error) {
      toast(spaceErrorMessage(error), { error: true });
    } finally {
      // Busy until the section shows the save: a second tap cannot save twice.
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

  // Nothing until the Labels are read: the Book page shows its own skeleton.
  if (!labels) return null;

  function add(event: Event) {
    event.preventDefault();
    const change = labelFor(typed, work, labels ?? [], new Date(), pageLanguage());
    if ('problem' in change) return setProblem(t(`labels.name-${change.problem}`));
    setProblem(undefined);
    setTyped('');
    save(async (own) => (await saveLabel(own, change.label, change.rkey)).state);
  }

  const { carried, fromSeries, others, all } = workLabels(work, labels, pageLanguage(), series);
  const onBook = carried.length + fromSeries.length > 0;

  return (
    <div class="labels">
      {onBook ? (
        <ul class="labels-chips" aria-label={t('labels.on-book')}>
          {fromSeries.map(({ rkey, value }) => (
            <li key={rkey} class="chip labels-chip labels-chip-series">
              <span class="labels-chip-name">{value.name}</span>
              <SeriesMark />
            </li>
          ))}
          {carried.map(({ rkey, value }) => (
            <li key={rkey} class="chip labels-chip">
              <span class="labels-chip-name">{value.name}</span>
              <button
                class="labels-chip-remove"
                type="button"
                disabled={saving}
                onClick={() => save(async (own) => (await saveLabel(own, detach(value, work), rkey)).state)}
              >
                <span aria-hidden="true">×</span>
                <span class="visually-hidden">{t('labels.remove', value.name)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p class="labels-hint">{t('labels.none')}</p>
      )}
      {fromSeries.length > 0 && <p class="labels-hint">{t('labels.series-hint')}</p>}

      <button class="chip labels-new-button" type="button" aria-expanded={adding} onClick={() => setAdding(!adding)}>
        <span class="labels-chip-plus" aria-hidden="true">
          +
        </span>
        {t('labels.add-label')}
      </button>

      {adding && (
        <form class="labels-new" onSubmit={add} noValidate>
          <div class="labels-row">
            <input
              ref={field}
              class="field"
              maxLength={nameLength}
              autoComplete="off"
              value={typed}
              aria-label={t('labels.new')}
              placeholder={t('labels.new')}
              aria-invalid={problem ? 'true' : undefined}
              aria-describedby="labels-new-hint"
              onInput={(event) => setTyped(event.currentTarget.value)}
            />
            <button class="button" type="submit" disabled={saving}>
              {t('labels.add')}
            </button>
          </div>
          <p class="labels-hint" id="labels-new-hint" data-error={problem ? '' : undefined}>
            {problem ?? t('labels.private')}
          </p>
        </form>
      )}

      {others.length > 0 && (
        <div class="labels-others" role="group" aria-label={t('labels.yours')} data-apart={onBook ? '' : undefined}>
          {onBook && (
            <p class="labels-hint" aria-hidden="true">
              {t('labels.yours')}
            </p>
          )}
          <div class="labels-chips">
            {others.map(({ rkey, value }) => (
              <button
                key={rkey}
                class="chip labels-chip labels-chip-add"
                type="button"
                disabled={saving}
                onClick={() => save(async (own) => (await saveLabel(own, attach(value, work), rkey)).state)}
              >
                <span class="labels-chip-plus" aria-hidden="true">
                  +
                </span>
                <span class="labels-chip-name">{value.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {all.length > 0 && (
        <details class="labels-edit">
          <summary class="labels-hint">{t('labels.edit')}</summary>
          <ul class="labels-edit-list">
            {all.map((label) => (
              <EditRow key={label.rkey} label={label} labels={labels} saving={saving} save={saveNow} />
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

// The Layers icon (Lucide), the Series mark of the app (Series Onboarding tag).
function SeriesMark() {
  return (
    <span class="labels-chip-mark">
      <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z" />
        <path d="M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12" />
        <path d="M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17" />
      </svg>
      <span class="visually-hidden">{t('labels.series-mark')}</span>
    </span>
  );
}

// One of the reader's Labels: a new name, or Delete, which asks first as it
// takes the Label off every book.
function EditRow({ label, labels, saving, save }: { label: Saved<Label>; labels: Saved<Label>[]; saving: boolean; save: (change: Change) => Promise<void> }) {
  const saved = label.value.name;
  // What the reader typed over the saved name. It lasts while that name is
  // the saved one: a rename, here or on another device, shows the new name.
  const [typed, setTyped] = useState<{ name: string; over: string }>();
  const name = typed?.over === saved ? typed.name : saved;
  const [problem, setProblem] = useState<string>();
  const [asking, setAsking] = useState(false);
  const hint = `labels-problem-${label.rkey}`;

  function rename(event: Event) {
    event.preventDefault();
    const change = renamed(label, name, labels, pageLanguage());
    if ('problem' in change) return setProblem(t(`labels.name-${change.problem}`));
    setProblem(undefined);
    // The name as it is saved, with no spaces around it; once the save ends, the saved name, even if the save failed.
    setTyped({ name: change.label.name, over: saved });
    if (change.label.name !== saved) void save(async (own) => (await saveLabel(own, change.label, label.rkey)).state).then(() => setTyped(undefined));
  }

  if (asking) {
    return (
      <li class="labels-edit-row">
        <p class="labels-ask">{t('labels.delete-ask', label.value.name)}</p>
        <div class="labels-row">
          <button class="button button-danger" type="button" disabled={saving} onClick={() => void save((own) => deleteLabel(own, label.rkey))}>
            {t('labels.delete')}
          </button>
          <button class="button button-quiet" type="button" onClick={() => setAsking(false)}>
            {t('labels.cancel')}
          </button>
        </div>
      </li>
    );
  }

  return (
    <li class="labels-edit-row">
      <form class="labels-row" onSubmit={rename} noValidate>
        <input
          class="field"
          maxLength={nameLength}
          autoComplete="off"
          value={name}
          aria-label={t('labels.name', label.value.name)}
          aria-invalid={problem ? 'true' : undefined}
          aria-describedby={problem ? hint : undefined}
          onInput={(event) => setTyped({ name: event.currentTarget.value, over: saved })}
        />
        <button class="button" type="submit" disabled={saving}>
          {t('labels.rename')}
        </button>
        <button class="button button-quiet button-danger" type="button" disabled={saving} aria-label={t('labels.delete-label', label.value.name)} onClick={() => setAsking(true)}>
          {t('labels.delete')}
        </button>
      </form>
      {problem && (
        <p class="labels-hint" id={hint} data-error="">
          {problem}
        </p>
      )}
    </li>
  );
}
