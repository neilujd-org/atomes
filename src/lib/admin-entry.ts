// The admin button (ATO-258): a round button that opens the admin panel from any
// screen of the app, for an Admin only (ADR 0020). The service worker caches the
// pages for every reader, so the HTML holds no trace of it: this script makes it
// once the session answer says Admin. The panel still checks the role on the server.
import { checkedAccount } from './auth/server-client';
import { t } from './i18n/i18n';

// Lucide `shield-user` (https://lucide.dev/icons/shield-user), with the attributes of the Icon component.
const shieldUser =
  '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>' +
  '<path d="M6.376 18.91a6 6 0 0 1 11.249.003"/><circle cx="12" cy="11" r="4"/></svg>';

export async function startAdminEntry(): Promise<void> {
  // In the panel, the tab bar and the sidebar are the way back.
  if (location.pathname === '/admin') return;
  const bottom = document.querySelector('[data-frame="bottom"]');
  if (!bottom) return;
  const account = await checkedAccount().catch(() => undefined);
  if (account?.admin !== true) return;
  const button = document.createElement('a');
  button.className = 'admin-fab';
  button.href = '/admin';
  button.title = t('admin.title');
  button.setAttribute('aria-label', t('admin.title'));
  button.innerHTML = shieldUser;
  bottom.after(button);
}
