// The badge on the Settings link of the frame (ADR 0022, ATO-180): how many
// readers asked to see the Profile. Filled in the browser, not by the page:
// the pages are cached by the service worker. A signed-out reader, an offline
// device or a failed call leaves the badge hidden.
import { t } from './i18n/i18n';

export async function startGuestBadge(): Promise<void> {
  const badges = document.querySelectorAll<HTMLElement>('[data-guest-badge]');
  if (badges.length === 0) return;
  try {
    const response = await fetch('/api/profile/guests/count', { cache: 'no-store', credentials: 'same-origin' });
    if (!response.ok) return;
    const { pending } = (await response.json()) as { pending: number };
    for (const badge of badges) {
      badge.hidden = pending === 0;
      badge.textContent = String(pending);
      badge.setAttribute('aria-label', t('profile.guest-badge', pending));
    }
  } catch {
    // Offline: no badge.
  }
}
