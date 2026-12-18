// The one-time notice on Home for a reader who had Shared categories before
// Profiles replaced them (ATO-186, ADR 0022 "At the deploy"): their Library is no
// longer public, copies held by others may stay, and Profile settings is where
// to choose again. The flag is kept by the Account on the server
// (src/lib/server/sharing-notice.ts); Dismiss deletes it, so it shows once
// across devices. Nothing shows until the server answers, or when it cannot be reached.
import { useEffect, useState } from 'preact/hooks';
import { t } from '../lib/i18n/i18n';

export interface SharingEndedClient {
  // Whether the Account still has the notice to see.
  load(): Promise<boolean>;
  // Stores that the reader saw it.
  dismiss(): Promise<void>;
}

const path = '/api/sharing-notice';

const liveClient: SharingEndedClient = {
  load: async () => {
    const response = await fetch(path, { cache: 'no-store', credentials: 'same-origin' });
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${path}`);
    return ((await response.json()) as { pending: boolean }).pending;
  },
  dismiss: async () => {
    const response = await fetch(path, { method: 'DELETE', cache: 'no-store', credentials: 'same-origin' });
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${path}`);
  },
};

export default function SharingEndedIsland() {
  return <SharingEnded client={liveClient} />;
}

export function SharingEnded({ client }: { client: SharingEndedClient }) {
  const [shown, setShown] = useState(false);

  useEffect(() => {
    client.load().then(setShown, () => setShown(false));
  }, [client]);

  if (!shown) return null;
  // Hidden at once; if the server did not store it, the notice comes back at the next visit.
  const dismiss = () => {
    setShown(false);
    client.dismiss().catch(() => undefined);
  };

  return (
    <section class="sharing-ended" aria-labelledby="sharing-ended-title">
      <h2 class="sharing-ended-title" id="sharing-ended-title">
        {t('notice.sharing-ended-title')}
      </h2>
      <p class="sharing-ended-text">{t('notice.sharing-ended-text')}</p>
      <div class="sharing-ended-actions">
        <a class="button" href="/settings#profile-title">
          {t('notice.sharing-ended-profile')}
        </a>
        <button class="button button-quiet" type="button" onClick={dismiss}>
          {t('notice.sharing-ended-dismiss')}
        </button>
      </div>
    </section>
  );
}
