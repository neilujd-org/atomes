// PROTOTYPE (ATO-258, phase 1): four ways for an Admin to open the admin panel
// from any screen. `?admin-entry=fab|nav|header|strip` picks one for this tab
// (kept in sessionStorage across pages); `?admin-entry=off` hides them all.
// Every entry is hidden in the HTML (the service worker caches the pages): it
// shows only once the session answer says the reader is an Admin. The panel
// still checks the role on the server (ADR 0020).
import { checkedAccount } from './auth/server-client';
import { t } from './i18n/i18n';

const variants = ['fab', 'nav', 'header', 'strip'] as const;
type Variant = (typeof variants)[number];
const storageKey = 'atomes.admin-entry-prototype';

function chosenVariant(): Variant | undefined {
  const asked = new URLSearchParams(location.search).get('admin-entry');
  if (asked === 'off') sessionStorage.removeItem(storageKey);
  else if (variants.includes(asked as Variant)) sessionStorage.setItem(storageKey, asked!);
  const kept = sessionStorage.getItem(storageKey);
  return variants.includes(kept as Variant) ? (kept as Variant) : undefined;
}

// What waits for an Admin: the same counts as the Admin row of Settings.
async function waitingText(): Promise<string> {
  function read<T>(path: string): Promise<T | undefined> {
    return fetch(path, { cache: 'no-store', credentials: 'same-origin' })
      .then((response) => (response.ok ? (response.json() as Promise<T>) : undefined))
      .catch(() => undefined);
  }
  const [reports, requests] = await Promise.all([
    read<{ unconfirmed: number }>('/api/admin/reports'),
    read<{ requests: unknown[] }>('/api/admin/requests'),
  ]);
  return [
    ...(reports?.unconfirmed ? [t('settings.admin-reports', reports.unconfirmed)] : []),
    ...(requests?.requests.length ? [t('settings.admin-requests', requests.requests.length)] : []),
  ].join(' · ');
}

export async function startAdminEntry(): Promise<void> {
  const variant = chosenVariant();
  if (!variant) return;
  const account = await checkedAccount().catch(() => undefined);
  if (account?.admin !== true) return;
  const here = location.pathname === '/admin';
  document.documentElement.dataset.adminEntry = variant;
  for (const entry of document.querySelectorAll<HTMLElement>(`[data-admin-entry="${variant}"]`)) {
    entry.hidden = false;
    const link = entry.matches('a') ? entry : entry.querySelector('a');
    if (here) link?.setAttribute('aria-current', 'page');
  }
  if (variant !== 'strip' || here) return;
  const text = await waitingText();
  for (const count of document.querySelectorAll<HTMLElement>('[data-admin-entry-count]')) {
    count.textContent = text;
    count.hidden = !text;
  }
}
