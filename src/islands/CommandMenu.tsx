// The command menu (⌘K, ATO-267; ui-direction "Command menu"). AppShell
// imports this module at the first use, so no page loads it before.
import { render } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { checkedAccount, openOwnSpace } from '../lib/auth/server-client';
import { onDevice } from '../lib/catalog/device';
import { libraryEntries, menuEntries, menuScreens, type MenuEntry } from '../lib/command-menu';
import { compareText, pageLanguage, t } from '../lib/i18n/i18n';
import { libraryBooks } from '../lib/library/browse';
import { loadLibrary } from '../lib/library/library';
import { librarySeries } from '../lib/library/series-mode';
import '../styles/command-menu.css';

// Asked once per page, at the first open: the Admin entry shows once the
// session says Admin; the Series and books once the Library of the reader's own
// Space is read. Only ISBNs leave the device (the Catalog), never the typed words.
let admin: Promise<boolean> | undefined;
let library: Promise<MenuEntry[]> | undefined;
let open = false;

async function readLibrary(): Promise<MenuEntry[]> {
  const own = await openOwnSpace();
  if (!own) return [];
  const { library } = await loadLibrary(own.space, () => undefined);
  const editions = await onDevice().editions([...library.copies, ...library.readingStatuses].map(({ value }) => value.isbn));
  const books = libraryBooks(library, editions, []);
  return libraryEntries(books, librarySeries(books, library, editions));
}

/**
 * `opener` gets the focus back at the close; by default, the focused element.
 * `firstWords` gives the words typed before the menu showed, read when its field takes the focus.
 */
export function openCommandMenu(opener = document.activeElement, firstWords = () => ''): void {
  if (open || document.querySelector('dialog[open]')) return;
  open = true;
  // A failed check gives no Admin entry until the next page.
  admin ??= checkedAccount().then((account) => account?.admin === true, () => false);
  // A failed read gives the screens and the Search row, and is tried again at the next open.
  library ??= readLibrary().catch(() => {
    library = undefined;
    return [];
  });
  const root = document.body.appendChild(document.createElement('div'));
  const closed = () => {
    render(null, root);
    root.remove();
    open = false;
    // Back to where the focus was (the browser does it too, not every one).
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
  };
  render(<CommandMenu admin={admin} library={library} firstWords={firstWords} onClosed={closed} />, root);
}

function CommandMenu({
  admin,
  library,
  firstWords,
  onClosed,
}: {
  admin: Promise<boolean>;
  library: Promise<MenuEntry[]>;
  firstWords: () => string;
  onClosed: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [words, setWords] = useState('');
  const [active, setActive] = useState(0);
  const [isAdmin, setAdmin] = useState(false);
  // Undefined while the Library is read.
  const [books, setBooks] = useState<MenuEntry[]>();

  useEffect(() => {
    dialog.current!.showModal();
    // After showModal: from there on, the letters go to the menu field.
    setWords(firstWords());
    void admin.then(setAdmin);
    void library.then(setBooks);
  }, [admin, library, firstWords]);

  // Empty only while the Library is read and no screen holds the words.
  const entries = useMemo(() => menuEntries(words, menuScreens(isAdmin), books, compareText(pageLanguage())), [words, isAdmin, books]);
  const current = Math.min(active, entries.length - 1);
  useEffect(() => document.getElementById(`menu-option-${current}`)?.scrollIntoView({ block: 'nearest' }), [current]);

  function go(entry: MenuEntry | undefined) {
    if (!entry) return;
    dialog.current!.close();
    location.assign(entry.href);
  }

  function onKeyDown(event: KeyboardEvent) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step) {
      event.preventDefault();
      if (entries.length > 0) setActive((current + step + entries.length) % entries.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      go(entries[current]);
    }
  }

  return (
    // A click on the backdrop closes it, as Escape does.
    <dialog ref={dialog} class="command-menu" aria-label={t('menu.title')} onClose={onClosed} onClick={(event) => event.target === event.currentTarget && event.currentTarget.close()}>
      <input
        class="command-menu-words"
        type="text"
        role="combobox"
        aria-label={t('menu.words')}
        placeholder={t('menu.words')}
        aria-expanded="true"
        aria-controls="menu-options"
        aria-autocomplete="list"
        aria-activedescendant={entries.length > 0 ? `menu-option-${current}` : undefined}
        autocomplete="off"
        spellcheck={false}
        value={words}
        onInput={(event) => (setWords(event.currentTarget.value), setActive(0))}
        onKeyDown={onKeyDown}
      />
      <ul class="command-menu-options" id="menu-options" role="listbox" aria-label={t('menu.title')}>
        {entries.map((entry, index) => (
          <li key={entry.href} id={`menu-option-${index}`} class="command-menu-option" role="option" aria-selected={index === current} onMouseMove={() => setActive(index)} onClick={() => go(entry)}>
            <span class="command-menu-label">{entry.label}</span>
            {entry.detail && <span class="command-menu-detail">{entry.detail}</span>}
          </li>
        ))}
      </ul>
      {!books && words.trim() && <p class="command-menu-reading">{t('menu.reading')}</p>}
      <p class="visually-hidden" role="status">{books || !words.trim() ? t('menu.found', entries.length) : t('menu.reading')}</p>
    </dialog>
  );
}
