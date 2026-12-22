// The Library in List mode: the books under letters, and the A to Z index
// that jumps to a letter. The rules are in src/lib/library/letters.ts.
import { t } from '../lib/i18n/i18n';
import { volumeLine, type LibraryBook, type SortBy } from '../lib/library/browse';
import { otherLetters, type Listed } from '../lib/library/letters';
import { bookHref } from '../lib/library/model';
import { Chunks, useBookWindow, type WindowKeep } from './book-window';
import { Cover } from './Cover';
import { NotOwnedChip } from './NotOwnedChip';

// "#" reads badly aloud.
const spoken = (letter: string | null) => (letter === otherLetters ? t('library.other-letters') : undefined);

// The A to Z index, in the toolbar: a row of letters on desktop, a rail on the
// right edge on the phone. Only the letters with books, and only in a long List.
// A finger that slides along it jumps to each letter it passes, as in a
// contacts app; a tap, a click or the keyboard jumps to one.
export function LetterIndex({ index }: Pick<Listed, 'index'>) {
  if (index.length === 0) return null;
  return (
    <nav class="library-index" aria-label={t('library.index')} onPointerDown={startScrub} onPointerMove={scrub}>
      {index.map(({ letter, target }) => (
        <button key={letter} type="button" data-target={target} aria-label={spoken(letter)} onClick={(event) => jump(event.currentTarget, target)}>
          {letter}
        </button>
      ))}
    </nav>
  );
}

// The index holds the pointer until it lifts, so the slide goes on when the
// finger leaves the narrow rail, and the click at the end goes to the index,
// not back to the letter the slide started on.
function startScrub(event: PointerEvent) {
  if (event.button !== 0) return;
  const index = event.currentTarget as HTMLElement;
  index.setPointerCapture(event.pointerId);
  delete index.dataset.at;
  scrub(event);
}

// The letter under the pointer, read inside the index so a finger beside the
// rail still counts; each new one jumps.
function scrub(event: PointerEvent) {
  const index = event.currentTarget as HTMLElement;
  if (!index.hasPointerCapture(event.pointerId)) return;
  const box = index.getBoundingClientRect();
  const inside = (at: number, from: number, to: number) => Math.min(Math.max(at, from + 1), to - 1);
  const letter = document.elementFromPoint(inside(event.clientX, box.left, box.right), inside(event.clientY, box.top, box.bottom))?.closest<HTMLElement>('button[data-target]');
  if (!letter || !index.contains(letter) || index.dataset.at === letter.dataset.target) return;
  index.dataset.at = letter.dataset.target;
  jump(letter, letter.dataset.target!);
}

// Shows the group of a letter and moves the focus there, so the next Tab is
// its first book. No smooth scroll: nothing to turn off for reduced motion.
function jump(from: HTMLElement, target: string) {
  const group = document.getElementById(target);
  const toolbar = from.closest<HTMLElement>('.library-toolbar');
  if (!group || !toolbar) return;
  // Desktop: the toolbar sticks to the top of the panel, so the group stops under it.
  const { position, top } = getComputedStyle(toolbar);
  group.style.scrollMarginTop = position === 'sticky' ? `${toolbar.offsetHeight + parseFloat(top)}px` : '';
  group.scrollIntoView();
  group.focus({ preventScroll: true });
}

// The rows near the screen only (book-window.tsx); every letter stays, so the index finds it.
export function LibraryList({ groups, sort, keep }: Pick<Listed, 'groups'> & { sort: SortBy; keep: WindowKeep }) {
  const { root, groups: chunked } = useBookWindow('list', groups.map(({ books }) => books), { rows: 24, guess: 60, ...keep });
  return (
    <div class="library-list" ref={root}>
      {groups.map(({ letter, target }, at) => (
        <section key={target} id={target} class="library-group" aria-labelledby={`${target}-title`} tabIndex={-1}>
          <h2 id={`${target}-title`} class="library-letter small-heading" aria-label={spoken(letter)}>
            {letter ?? t(`library.sort.${sort}`)}
          </h2>
          <Chunks chunks={chunked[at] ?? []} item={(book) => <Row key={book.work} book={book} />} />
        </section>
      ))}
    </div>
  );
}

function Row({ book }: { book: LibraryBook }) {
  const volume = volumeLine(book);
  const line = [volume, book.volumeTitle].filter(Boolean).join(' · ');
  return (
    <li>
      <a class={book.owned ? 'library-row' : 'library-row library-not-owned'} href={bookHref(book.work)}>
        <Cover class="library-row-cover" src={book.cover} title={book.title} series={book.series} volumeTitle={book.volumeTitle} volume={volume} />
        <span class="library-row-main">
          <span class="library-row-title">{book.title}</span>
          {line && <span class="library-row-line">{line}</span>}
        </span>
        <span class="library-row-author">{book.authors.join(', ')}</span>
        {/* Unread is most books: it says nothing (CORE-110). "Not owned" in its colour (Q8). */}
        <span class="library-row-status">
          {book.status !== 'unread' && t(`status.${book.status}`)}
          {book.status !== 'unread' && !book.owned && ' · '}
          {!book.owned && <NotOwnedChip label={t('library.not-owned')} />}
        </span>
      </a>
    </li>
  );
}
