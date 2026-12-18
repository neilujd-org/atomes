// The Profile group of Settings, a Preact island (ADR 0022): the display name,
// the Audience, the six parts, the link and its renewal, and a search of the
// other readers of this instance by name. Kept by the Account on the server
// (src/lib/server/profile.ts). The server checks everything again: the name
// length, the Audience, the parts.
import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../lib/i18n/i18n';
import type { PublishingState } from '../lib/sharing/published';
import { HiddenList } from './Hidden';
import PublishProfile from './PublishProfile';
import { partNames, type Parts } from '../lib/library/visible';

interface Settings {
  name: string;
  audience: 'private' | 'shared' | 'public';
  parts: Parts;
  indexing: boolean;
  giftCheck: boolean;
  link: string | null;
}

const path = '/api/profile';
const audiences = ['private', 'shared', 'public'] as const;

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', credentials: 'same-origin', ...init });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return (await response.json()) as T;
}

const send = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export default function ProfileIsland() {
  const [settings, setSettings] = useState<Settings>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; problem: boolean }>();
  // Published on the AT Protocol Account (ADR 0022): saving a Profile that leaves Public unpublishes it.
  const [publishing, setPublishing] = useState<PublishingState>();
  const [saved, setSaved] = useState(0);
  const leaving = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    call<Settings>(path).then(setSettings, () => setMessage({ text: t('profile.load-failed'), problem: true }));
  }, []);

  if (!settings) return message ? <p class="row-error" role="alert">{message.text}</p> : null;

  const change = (next: Partial<Settings>) => setSettings({ ...settings, ...next });
  const origin = typeof location === 'undefined' ? '' : location.origin;

  function save(event: Event) {
    event.preventDefault();
    if (!settings) return;
    const name = settings.name.trim();
    if (name.length === 0 || [...name].length > 40) return setMessage({ text: t('profile.name-invalid'), problem: true });
    // The reader is warned first: a delete on the PDS is only a request.
    if (publishing?.published && settings.audience !== 'public') return leaving.current?.showModal();
    void commit();
  }

  async function commit() {
    if (!settings) return;
    const name = settings.name.trim();
    setBusy(true);
    setMessage(undefined);
    try {
      const { audience, parts, indexing, giftCheck } = settings;
      setSettings(await call<Settings>(path, send('PUT', { name, audience, parts, indexing, giftCheck })));
      setMessage({ text: t('profile.saved'), problem: false });
      setSaved((count) => count + 1);
    } catch {
      setMessage({ text: t('profile.failed'), problem: true });
    } finally {
      setBusy(false);
    }
  }

  async function newLink() {
    setBusy(true);
    setMessage(undefined);
    try {
      const { link } = await call<{ link: string }>(`${path}/link`, send('POST'));
      change({ link });
    } catch {
      setMessage({ text: t('profile.failed'), problem: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <form class="profile-settings" onSubmit={save}>
        <p class="row-hint">{t('profile.hint')}</p>
        <label class="row-label" for="profile-name">
          {t('profile.name')}
        </label>
        <input
          class="field"
          id="profile-name"
          type="text"
          maxLength={80}
          autocomplete="off"
          aria-describedby="profile-name-hint"
          value={settings.name}
          onInput={(event) => change({ name: event.currentTarget.value })}
        />
        <p class="row-hint" id="profile-name-hint">
          {t('profile.name-hint')}
        </p>

        <label class="row-label" for="profile-audience">
          {t('profile.audience')}
        </label>
        <select class="field" id="profile-audience" aria-describedby="profile-audience-hint" value={settings.audience} onChange={(event) => change({ audience: event.currentTarget.value as Settings['audience'] })}>
          {audiences.map((audience) => (
            <option value={audience} selected={settings.audience === audience}>
              {t(`profile.audience-${audience}`)}
            </option>
          ))}
        </select>
        <p class="row-hint" id="profile-audience-hint">
          {t('profile.audience-hint')}
        </p>

        {/* One switch per line, with space between them, like the other switch groups of Settings. */}
        <div class="sharing">
          <div>
            <p class="row-label" id="profile-parts">
              {t('profile.parts')}
            </p>
            <p class="row-hint">{t('profile.parts-hint')}</p>
          </div>
          {partNames.map((part) => (
            <div class="row sharing-row" key={part}>
              <p class="row-label" id={`profile-part-${part}`}>
                {t(`profile.part-${part}`)}
              </p>
              <input
                class="switch"
                type="checkbox"
                role="switch"
                aria-labelledby={`profile-part-${part}`}
                checked={settings.parts[part]}
                onChange={(event) => change({ parts: { ...settings.parts, [part]: event.currentTarget.checked } })}
              />
            </div>
          ))}

          <div class="row sharing-row">
            <div>
              <p class="row-label" id="profile-indexing">
                {t('profile.indexing')}
              </p>
              <p class="row-hint">{t('profile.indexing-hint')}</p>
            </div>
            <input
              class="switch"
              type="checkbox"
              role="switch"
              aria-labelledby="profile-indexing"
              checked={settings.indexing}
              onChange={(event) => change({ indexing: event.currentTarget.checked })}
            />
          </div>

          <div class="row sharing-row">
            <div>
              <p class="row-label" id="profile-gift-check">
                {t('profile.gift-check')}
              </p>
              <p class="row-hint">{t('profile.gift-check-hint')}</p>
              <GiftCheckCount />
            </div>
            <input
              class="switch"
              type="checkbox"
              role="switch"
              aria-labelledby="profile-gift-check"
              checked={settings.giftCheck}
              onChange={(event) => change({ giftCheck: event.currentTarget.checked })}
            />
          </div>
        </div>

        {/* Not the main action: the Account group above owns the one main action of Settings (Q7). */}
        <button class="button" type="submit" disabled={busy}>
          {t('profile.save')}
        </button>
        {message && (
          <p class={message.problem ? 'row-error' : 'row-hint'} role={message.problem ? 'alert' : 'status'}>
            {message.text}
          </p>
        )}
      </form>

      <PublishProfile reload={saved} onState={setPublishing} />
      {/* Cancel comes first, so the dialog focuses it. */}
      <dialog ref={leaving} class="confirm" aria-labelledby="publish-leave-title" aria-describedby="publish-leave-text">
        <h2 class="confirm-title" id="publish-leave-title">
          {t('publish.leave-title')}
        </h2>
        <p class="confirm-text" id="publish-leave-text">
          {t('publish.leave-text')}
        </p>
        <div class="confirm-actions">
          <button class="button" type="button" onClick={() => leaving.current?.close()}>
            {t('publish.cancel')}
          </button>
          <button
            class="button button-main"
            type="button"
            onClick={() => {
              leaving.current?.close();
              void commit();
            }}
          >
            {t('publish.leave')}
          </button>
        </div>
      </dialog>

      <div class="profile-link">
        <p class="row-label">{t('profile.link')}</p>
        {settings.link ? (
          <p class="row-hint">
            <a href={`/profile/${settings.link}`} data-profile-link>
              {`${origin}/profile/${settings.link}`}
            </a>
          </p>
        ) : (
          <p class="row-hint">{t('profile.link-none')}</p>
        )}
        <button class="button" type="button" disabled={busy || !settings.link} onClick={() => void newLink()}>
          {t('profile.link-new')}
        </button>
        <p class="row-hint">{t('profile.link-new-hint')}</p>
      </div>

      <HiddenList />

      <Guests />
      <Find />
    </>
  );
}

// "N checks in the last 30 days": a number, never who asked or what.
function GiftCheckCount() {
  const [count, setCount] = useState<number>();
  useEffect(() => {
    call<{ count: number }>(`${path}/gift-check`).then(({ count: n }) => setCount(n), () => undefined);
  }, []);
  return count === undefined ? null : (
    <p class="row-hint" data-gift-check-count>
      {t('profile.gift-check-count', count)}
    </p>
  );
}

interface Person {
  id: string;
  name: string | null;
}

// The readers who asked to see a Private Profile, and its Guests (ADR 0022):
// each shows by display name only. The server acts on the Guests of this Account only.
function Guests() {
  const [lists, setLists] = useState<{ requests: Person[]; guests: Person[] }>();
  const [problem, setProblem] = useState(false);

  useEffect(() => {
    call<{ requests: Person[]; guests: Person[] }>(`${path}/guests`).then(setLists, () => setProblem(true));
  }, []);

  async function act(action: 'accept' | 'ignore' | 'block' | 'remove', id: string) {
    setProblem(false);
    try {
      setLists(await call(`${path}/guests/${action}`, send('POST', { id })));
      // The badge of the frame counts the requests.
      void import('../lib/guest-badge').then(({ startGuestBadge }) => startGuestBadge());
    } catch {
      setProblem(true);
    }
  }

  const person = ({ id, name }: Person, actions: ('accept' | 'ignore' | 'block' | 'remove')[]) => (
    <li key={id}>
      <span>{name ?? t('profile.guest-anonymous')}</span>
      <span class="profile-guests-actions">
        {actions.map((action) => (
          <button class="button" type="button" onClick={() => void act(action, id)}>
            {t(`profile.guest-${action}`)}
          </button>
        ))}
      </span>
    </li>
  );

  return (
    <section class="profile-guests" aria-label={t('profile.guests')}>
      <p class="row-label">{t('profile.guest-requests')}</p>
      {problem && (
        <p class="row-error" role="alert">
          {t('profile.guest-failed')}
        </p>
      )}
      {lists && lists.requests.length === 0 && <p class="row-hint">{t('profile.guest-requests-none')}</p>}
      {lists && lists.requests.length > 0 && <ul aria-label={t('profile.guest-requests')}>{lists.requests.map((one) => person(one, ['accept', 'ignore', 'block']))}</ul>}
      <p class="row-label">{t('profile.guests')}</p>
      {lists && lists.guests.length === 0 && <p class="row-hint">{t('profile.guests-none')}</p>}
      {lists && lists.guests.length > 0 && <ul aria-label={t('profile.guests')}>{lists.guests.map((one) => person(one, ['remove']))}</ul>}
    </section>
  );
}

// The other readers of this instance, by display name.
function Find() {
  const [words, setWords] = useState('');
  const [found, setFound] = useState<{ name: string; link: string }[]>();
  const [problem, setProblem] = useState(false);

  async function find(event: Event) {
    event.preventDefault();
    setProblem(false);
    try {
      setFound((await call<{ profiles: { name: string; link: string }[] }>(`${path}/search?q=${encodeURIComponent(words)}`)).profiles);
    } catch {
      setProblem(true);
    }
  }

  return (
    <form class="profile-find" role="search" onSubmit={(event) => void find(event)}>
      <label class="row-label" for="profile-find">
        {t('profile.find')}
      </label>
      <input class="field" id="profile-find" type="search" autocomplete="off" value={words} onInput={(event) => setWords(event.currentTarget.value)} />
      <button class="button" type="submit">
        {t('profile.find-go')}
      </button>
      {problem && (
        <p class="row-error" role="alert">
          {t('profile.find-failed')}
        </p>
      )}
      {found && found.length === 0 && <p class="row-hint">{t('profile.find-none')}</p>}
      {found && found.length > 0 && (
        <ul aria-label={t('profile.found')}>
          {found.map(({ name, link }) => (
            <li key={link}>
              <a href={`/profile/${link}`}>{name}</a>
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}
