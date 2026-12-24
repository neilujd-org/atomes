// The command menu (⌘K, ATO-267; ui-direction "Command menu"). AppShell
// imports this module at the first use, so no page loads it before.
import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { checkedAccount } from '../lib/auth/server-client';
import { menuEntries, menuScreens, type MenuEntry } from '../lib/command-menu';
import { compareText, pageLanguage, t } from '../lib/i18n/i18n';
import '../styles/command-menu.css';

// Asked once per page, at the first open: the Admin entry shows once the
// session says Admin. The Series and books of the Library come next (ATO-267, part 2).
let admin: Promise<boolean> | undefined;
const library: MenuEntry[] = [];
let open = false;

export function openCommandMenu(): void {
  if (open || document.querySelector('dialog[open]')) return;
  open = true;
  // A failed check gives no Admin entry until the next page.
  admin ??= checkedAccount().then((account) => account?.admin === true, () => false);
  const opener = document.activeElement;
  const root = document.body.appendChild(document.createElement('div'));
  const closed = () => {
    render(null, root);
    root.remove();
    open = false;
    // Back to where the focus was (the browser does it too, not every one).
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
  };
  render(<CommandMenu admin={admin} onClosed={closed} />, root);
}

function CommandMenu({ admin, onClosed }: { admin: Promise<boolean>; onClosed: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [words, setWords] = useState('');
  const [active, setActive] = useState(0);
  const [isAdmin, setAdmin] = useState(false);

  useEffect(() => {
    dialog.current!.showModal();
    void admin.then(setAdmin);
  }, [admin]);

  // Never empty: the screens with no words, the Search row with words.
  const entries = menuEntries(words, menuScreens(isAdmin), library, compareText(pageLanguage()));
  const current = Math.min(active, entries.length - 1);
  useEffect(() => document.getElementById(`menu-option-${current}`)?.scrollIntoView({ block: 'nearest' }), [current]);

  function go(entry: MenuEntry) {
    dialog.current!.close();
    location.assign(entry.href);
  }

  function onKeyDown(event: KeyboardEvent) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step) {
      event.preventDefault();
      setActive((current + step + entries.length) % entries.length);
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
        aria-activedescendant={`menu-option-${current}`}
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
      <p class="visually-hidden" role="status">{t('menu.found', entries.length)}</p>
    </dialog>
  );
}
