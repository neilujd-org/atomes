// The Shelf Check result screen (CORE-120), a Preact island (ADR 0014) in the
// `<dialog data-result>` of Check a book (src/pages/check.astro), which also
// holds its styles. Amber when the reader does not own the book, green when
// they do, neutral when this device cannot tell. The rule is
// src/lib/library/shelf-check.ts; online and offline answers render here the
// same way. Book data comes from outside sources: Preact renders it as text.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Edition } from '../lib/catalog/catalog';
import { lineName } from '../lib/catalog/lines';
import { pageLanguage, t } from '../lib/i18n/i18n';
import { bookHref, languageName, lineLabel } from '../lib/library/model';
import { seriesBar, type SeriesLine, type ShelfCheck, type ShelfCheckKind } from '../lib/library/shelf-check';
import { Cover } from './Cover';

export type ResultTone = 'go' | 'owned' | 'unknown';

// Green: the reader owns it, or has its Volume in another edition. Neutral:
// this device cannot tell. Amber: any other answer (a book they can get).
export function resultTone(kind: ShelfCheckKind): ResultTone {
  if (kind === 'owned' || kind === 'other-edition') return 'owned';
  return kind === 'unknown' ? 'unknown' : 'go';
}

export interface ResultBook {
  isbn: string;
  work: string;
  // Undefined offline when this device has no Catalog data for the ISBN: the answer only.
  edition?: Edition;
  // The title to show with no Edition (typed on a Copy, else the ISBN).
  title: string;
}

export interface ResultProps {
  book: ResultBook;
  check: ShelfCheck;
  // The cover image, none offline when this device has not kept it.
  cover: string | null;
  // When the first Copy was added (owned).
  addedAt?: string;
  // The Series card is coming (its Edition Line loads): a loading card in its
  // place, that says the actions need not wait for it.
  seriesLoading?: boolean;
  // While the follow saves: a second tap cannot save twice.
  following?: boolean;
  // While a Copy, a To Buy record or the follow of a count saves: which button shows it.
  saving?: 'add' | 'read' | 'to-buy' | 'count';
  // other-edition: the name of the Edition Line of the Edition the reader has.
  otherLine?: string;
  // After Quick Add of a Volume from another Edition Line: "Count it as
  // Volume n of <line>?" (glossary: Volume from another edition), in place
  // of the actions. Yes or No; closing the screen is No.
  count?: { volume: number; line: string };
  onCount?: (yes: boolean) => void;
  // Where Check a book was opened from: from To Buy, Add to To Buy is the
  // main action; from anywhere else, I have it is.
  entry: 'check' | 'to-buy';
  // The browser can open a camera.
  canScan: boolean;
  onClose: () => void;
  onScan: () => void;
  // Saves a Copy; `read`: with the Reading Status read; `dated`: got today,
  // else Already mine, with no day (ADR 0019).
  onAdd: (read: boolean, dated: boolean) => void;
  onToBuy: () => void;
  onFollow?: () => void;
}

export function ShelfCheckResult(props: ResultProps) {
  const { book, check, cover, addedAt, seriesLoading = false, saving, canScan, onClose, onScan } = props;
  const { edition } = book;
  const status = t(`status.${check.status}`);
  const pill = {
    owned: t('check.owned'),
    'other-edition': t('check.other-edition', props.otherLine ?? (check.other ? lineLabel(lineName([check.other])) : '')),
    missing: t('check.missing', check.followed?.title ?? ''),
    read: t('check.read', status),
    new: t('check.new'),
    unknown: t('check.unknown'),
  }[check.kind];
  const volumes = edition?.volumes ?? [];
  const volume = volumes.length > 0 ? t('book.volumes', volumes) : '';
  const title = edition?.series && volume ? `${edition.series.title}, ${volume}` : (edition?.title ?? book.title);
  const subline = edition ? [edition.authors.join(', '), edition.publisher].filter(Boolean).join(' · ') : '';
  const chips = [edition && languageName(edition), edition?.format, t('book.isbn', book.isbn)].filter((chip): chip is string => Boolean(chip));
  const linked = check.kind === 'owned' || check.kind === 'read';
  const added = check.kind === 'owned' && addedAt ? t('check.added-on', new Intl.DateTimeFormat(pageLanguage(), { dateStyle: 'long' }).format(new Date(addedAt))) : '';

  return (
    <div class="result-screen glow-arrive" data-tone={resultTone(check.kind)}>
      <div class="glow result-glow" aria-hidden="true">
        <span class="glow-blob glow-b1 result-b1" />
        <span class="glow-blob glow-b2 result-b2" />
        <span class="glow-blob glow-b3 result-b3" />
        <span class="result-fade" />
      </div>
      <div class="result-scroll">
        <div class="result-header">
          <button class="icon-button" type="button" aria-label={t('common.close')} disabled={saving !== undefined} onClick={onClose}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
          <span class="small-heading">{t('check.result')}</span>
          {canScan ? (
            <button class="icon-button" type="button" aria-label={t('add.scan')} disabled={saving !== undefined} onClick={onScan}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16" />
              </svg>
            </button>
          ) : (
            <span class="result-round-space" />
          )}
        </div>

        <div class="result-top">
          <div class="result-stage">
            <span class="glow-ring glow-r1" aria-hidden="true" />
            <span class="glow-ring glow-r2" aria-hidden="true" />
            <span class="glow-ring glow-r3" aria-hidden="true" />
            <span class="glow-halo" aria-hidden="true" />
            <Cover
              class="result-cover"
              src={cover}
              title={edition?.title ?? book.title}
              series={edition?.series?.title ?? null}
              volumeTitle={edition?.volumeTitle ?? null}
              volume={volume}
            />
          </div>
          {/* Focused when the screen opens, not tabbable: screen readers say the answer first. */}
          <p class="result-pill" tabindex={-1} data-result-answer>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              {check.kind === 'owned' || check.kind === 'other-edition' ? (
                <>
                  <circle cx="12" cy="12" r="9" />
                  <path d="M8.5 12.5l2.5 2.5 4.5-5" />
                </>
              ) : check.kind === 'unknown' ? (
                <path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01" />
              ) : (
                <path d="M12 5v14M5 12h14" />
              )}
            </svg>
            <span>{pill}</span>
          </p>
        </div>

        <div class="result-text">
          <h2 class="result-title">{linked ? <a href={bookHref(book.work)}>{title}</a> : title}</h2>
          {subline && <p class="result-subline">{subline}</p>}
          {check.kind === 'unknown' && !edition && <p class="result-quiet">{t('check.unknown-text')}</p>}
        </div>

        {check.series ? (
          <SeriesCard series={check.series} volumes={volumes} following={props.following ?? false} onFollow={props.onFollow} />
        ) : (
          seriesLoading && edition?.series && <SeriesCardLoading series={edition.series.title} />
        )}
        {added && <p class="result-quiet result-added">{added}</p>}

        <ul class="result-chips">
          {chips.map((chip) => (
            <li key={chip} class="chip result-chip">
              {chip}
            </li>
          ))}
          {/* One quiet mention (CORE-111): a Copy is never Shared, nothing to change. */}
          <li class="chip result-chip">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect width="18" height="11" x="3" y="11" rx="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
            {t('add.private')}
          </li>
        </ul>

        {props.count ? <CountQuestion {...props} count={props.count} /> : <Actions {...props} />}
      </div>
    </div>
  );
}

// Not owned: I have it (a Copy, as Quick Add makes), Add and mark as read,
// and Add to To Buy, whose first is the main action of the entry (CORE-185). Owned: Scan another book, and Add
// another Copy (To Buy refuses a book the reader owns). No Catalog data
// offline: nothing to add. Above the adds, Got today (the default) or Already
// mine; a new book starts again from Got today (the island's key is the ISBN).
function Actions({ book, check, saving, entry, canScan, onScan, onAdd, onToBuy }: ResultProps) {
  const [dated, setDated] = useState(true);
  const gotWhen = (
    <div class="segmented got-when" role="radiogroup" aria-label={t('add.got-when')}>
      {[true, false].map((today) => (
        <label key={String(today)} class="segment">
          <input type="radio" name="result-got" checked={dated === today} disabled={saving !== undefined} onChange={() => setDated(today)} />
          <span>{t(today ? 'add.got-today' : 'add.already-mine')}</span>
        </label>
      ))}
    </div>
  );
  const busy = (which: 'add' | 'read' | 'to-buy') => ({ disabled: saving !== undefined, 'aria-busy': saving === which || undefined });
  const scan = canScan && (
    <button class="result-action result-primary" type="button" disabled={saving !== undefined} onClick={onScan}>
      {t('check.scan-another')}
    </button>
  );
  if (!book.edition) return scan ? <div class="result-actions">{scan}</div> : null;
  // The reader has this Volume in another edition: nothing to buy, a Copy of this Edition still can be added.
  if (check.kind === 'other-edition') {
    return (
      <div class="result-actions">
        {scan}
        {gotWhen}
        <button class={`result-action ${scan ? 'result-secondary' : 'result-primary'}`} type="button" {...busy('add')} onClick={() => onAdd(false, dated)}>
          {t('check.have-it')}
        </button>
      </div>
    );
  }
  if (check.kind === 'owned') {
    return (
      <div class="result-actions">
        {scan}
        {gotWhen}
        <button class={`result-action ${scan ? 'result-secondary' : 'result-primary'}`} type="button" {...busy('add')} onClick={() => onAdd(false, dated)}>
          {t('book.add-copy')}
        </button>
      </div>
    );
  }
  const toBuyFirst = entry === 'to-buy';
  const toBuy = (
    <button class={`result-action ${toBuyFirst ? 'result-primary' : 'result-secondary'}`} type="button" {...busy('to-buy')} onClick={onToBuy}>
      {t('check.add-to-buy')}
    </button>
  );
  return (
    <div class="result-actions">
      {toBuyFirst && toBuy}
      {gotWhen}
      <button class={`result-action ${toBuyFirst ? 'result-secondary' : 'result-primary'}`} type="button" {...busy('add')} onClick={() => onAdd(false, dated)}>
        {t('check.have-it')}
      </button>
      {check.status !== 'read' && (
        <button class="result-action result-secondary" type="button" {...busy('read')} onClick={() => onAdd(true, dated)}>
          {t('check.add-read')}
        </button>
      )}
      {!toBuyFirst && toBuy}
    </div>
  );
}

// "Count it as Volume n of <line>?", once the Copy is saved. Focused when it
// shows: the buttons the reader tapped are gone.
function CountQuestion({ count, saving, onCount }: ResultProps & { count: NonNullable<ResultProps['count']> }) {
  const question = useRef<HTMLParagraphElement>(null);
  useEffect(() => question.current?.focus(), []);
  const busy = { disabled: saving !== undefined, 'aria-busy': saving === 'count' || undefined };
  return (
    <div class="result-actions" role="group" aria-labelledby="result-count-question">
      <p class="result-question" id="result-count-question" tabindex={-1} ref={question}>
        {t('check.count-question', count.volume, count.line)}
      </p>
      <button class="result-action result-primary" type="button" {...busy} onClick={() => onCount?.(true)}>
        {t('check.count-yes')}
      </button>
      <button class="result-action result-secondary" type="button" disabled={saving !== undefined} onClick={() => onCount?.(false)}>
        {t('check.count-no')}
      </button>
    </div>
  );
}

// The Series card while the Edition Line loads, at its height: a spinner, a
// sweep on the bar, and a line that says the reader can go on meanwhile.
function SeriesCardLoading({ series }: { series: string }) {
  return (
    <section class="card result-card result-card-loading" aria-label={t('check.your-series')} aria-busy="true">
      <div class="result-card-head">
        <span class="result-card-title">{t('check.your-series')}</span>
        <span class="result-spinner" aria-hidden="true" />
      </div>
      <div class="result-bar result-bar-loading" aria-hidden="true">
        <span class="result-bar-sweep" />
      </div>
      <p class="result-quiet">{t('check.series-loading', series)}</p>
    </section>
  );
}

// "Your Series": the counts, the Edition Line drawn (seriesBar), the Series
// line, and Follow for a Series neither followed nor dropped.
function SeriesCard({ series, volumes, following, onFollow }: { series: SeriesLine; volumes: number[]; following: boolean; onFollow?: () => void }) {
  const bar = seriesBar(series, volumes);
  return (
    <section class="card result-card" aria-label={t('check.your-series')}>
      <div class="result-card-head">
        <span class="result-card-title">{t('check.your-series')}</span>
        <span class="result-quiet">{t('check.series-counts', series.owned, series.read)}</span>
      </div>
      {'segments' in bar ? (
        <div class="result-segments" aria-hidden="true">
          {bar.segments.map((state, at) => (
            <span key={at} class="result-segment" data-state={state} />
          ))}
        </div>
      ) : (
        <div class="result-bar" aria-hidden="true">
          <span class="result-bar-fill" style={{ width: `${bar.ownedShare * 100}%` }} />
          {bar.at !== undefined && <span class="result-bar-mark" style={{ left: `${bar.at * 100}%` }} />}
        </div>
      )}
      <div class="result-card-foot">
        <p class="result-quiet">{t('check.series-line', series.owned, series.total, series.missing)}</p>
        {series.followable && onFollow && (
          <button class="result-follow" type="button" disabled={following} aria-busy={following || undefined} onClick={onFollow}>
            {t('series.follow')}
          </button>
        )}
      </div>
    </section>
  );
}
