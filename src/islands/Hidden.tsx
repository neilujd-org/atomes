// Hidden (ADR 0022, glossary): the switch that keeps a Work, a Series or a Label
// off the Profile, and the list in Profile settings where each shows again.
// The marks live on the server only (src/lib/server/hidden.ts): never a record
// on the PDS, never in the Library of the device.
import { useEffect, useState } from 'preact/hooks';
import { t } from '../lib/i18n/i18n';
import { isWorkId } from '../lib/library/ids';
import type { HiddenKind } from '../lib/library/hidden';

interface Item {
  kind: HiddenKind;
  id: string;
  name: string;
}

const path = '/api/hidden';

async function call(body?: { kind: HiddenKind; id: string; hidden: boolean; name?: string }): Promise<Item[]> {
  const response = await fetch(path, {
    cache: 'no-store',
    credentials: 'same-origin',
    ...(body && { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${path}`);
  return ((await response.json()) as { items: Item[] }).items;
}

// A typed book moves to its Catalog Work (ATO-35): its Hidden mark moves
// first, so the book stays Hidden at each step. The mark goes on the Catalog
// Work before it leaves the `isbn:` Work. Throws when the server cannot be
// asked (offline): then the book does not move.
export async function moveHiddenMark(from: string, to: string, name: string): Promise<void> {
  const items = await call();
  if (!items.some((item) => item.kind === 'work' && item.id === from)) return;
  await call({ kind: 'work', id: to, hidden: true, name });
  await call({ kind: 'work', id: from, hidden: false });
}

// The Book page: `?work=<Catalog identifier>`. The title is the one the page shows.
export default function BookHiddenIsland() {
  const work = new URLSearchParams(location.search).get('work') ?? '';
  return isWorkId(work) ? <HiddenSwitch kind="work" id={work} name={() => document.querySelector('[data-title]')?.textContent ?? ''} frame="group card" /> : null;
}

// `frame`: classes of the box around it, when the page gives it a card.
export function HiddenSwitch({ kind, id, name, frame = '' }: { kind: HiddenKind; id: string; name: () => string; frame?: string }) {
  const [items, setItems] = useState<Item[]>();
  const [problem, setProblem] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setItems(undefined);
    call().then(setItems, () => undefined);
  }, [kind, id]);

  // Offline or signed out: nothing to switch.
  if (!items) return null;
  const hidden = items.some((item) => item.kind === kind && item.id === id);

  async function change(hide: boolean) {
    setBusy(true);
    setProblem(false);
    try {
      setItems(await call({ kind, id, hidden: hide, name: name() }));
    } catch {
      setProblem(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class={`hidden-switch ${frame}`.trim()}>
      <div class="hidden-switch-row">
        <p id={`hidden-${kind}`}>{t(`profile.hidden-${kind}`)}</p>
        <input
          class="switch"
          type="checkbox"
          role="switch"
          aria-labelledby={`hidden-${kind}`}
          aria-describedby={`hidden-${kind}-hint`}
          checked={hidden}
          disabled={busy}
          onChange={(event) => void change(event.currentTarget.checked)}
        />
      </div>
      <p class="hidden-switch-hint" id={`hidden-${kind}-hint`}>
        {t(kind === 'work' ? 'profile.hidden-hint-work' : 'profile.hidden-hint-group')}
      </p>
      {problem && (
        <p class="hidden-switch-hint" role="alert">
          {t('profile.hidden-failed')}
        </p>
      )}
    </div>
  );
}

// Profile settings: what is Hidden, each with a button that shows it again.
export function HiddenList() {
  const [items, setItems] = useState<Item[]>();
  const [problem, setProblem] = useState(false);

  useEffect(() => {
    call().then(setItems, () => setProblem(true));
  }, []);

  async function show({ kind, id }: Item) {
    setProblem(false);
    try {
      setItems(await call({ kind, id, hidden: false }));
    } catch {
      setProblem(true);
    }
  }

  return (
    <div class="profile-hidden">
      <p class="row-label" id="profile-hidden">
        {t('profile.hidden-title')}
      </p>
      <p class="row-hint">{t('profile.hidden-hint')}</p>
      {items && items.length === 0 && <p class="row-hint">{t('profile.hidden-none')}</p>}
      {items && items.length > 0 && (
        <ul aria-labelledby="profile-hidden">
          {items.map((item) => (
            <li key={`${item.kind}:${item.id}`}>
              <span>
                {item.name || item.id} <span class="row-hint">· {t(`profile.hidden-kind-${item.kind}`)}</span>
              </span>
              <button class="button" type="button" aria-label={t('profile.hidden-show-named', item.name || item.id)} onClick={() => void show(item)}>
                {t('profile.hidden-show')}
              </button>
            </li>
          ))}
        </ul>
      )}
      {problem && (
        <p class="row-error" role="alert">
          {t('profile.hidden-failed')}
        </p>
      )}
    </div>
  );
}
