// The "Email me when a reader accepts my request" switch of Settings, a Preact
// island (ADR 0022, "Guests"): kept by the Account on the server
// (src/lib/server/guest-mail.ts), on by default. It stays disabled until the server answers.
import { useEffect, useState } from 'preact/hooks';
import { t } from '../lib/i18n/i18n';

export interface GuestMailClient {
  // The switch of the Account.
  load(): Promise<boolean>;
  // What the server kept.
  save(on: boolean): Promise<boolean>;
}

const path = '/api/guest-mail';

async function answer(response: Response): Promise<boolean> {
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${path}`);
  return ((await response.json()) as { acceptedMail: boolean }).acceptedMail;
}

const liveClient: GuestMailClient = {
  load: async () => answer(await fetch(path, { cache: 'no-store', credentials: 'same-origin' })),
  save: async (on) =>
    answer(
      await fetch(path, {
        method: 'PUT',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ acceptedMail: on }),
      }),
    ),
};

export default function GuestMailIsland() {
  return <GuestMail client={liveClient} />;
}

export function GuestMail({ client }: { client: GuestMailClient }) {
  const [on, setOn] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    client.load().then(setOn, () => setProblem(t('settings.guest-mail-load-failed')));
  }, [client]);

  function change(input: HTMLInputElement) {
    const wanted = input.checked;
    setBusy(true);
    setProblem(undefined);
    client
      .save(wanted)
      .then(setOn, () => {
        // The switch shows what the server keeps.
        input.checked = on ?? false;
        setProblem(t('settings.guest-mail-failed'));
      })
      .finally(() => setBusy(false));
  }

  return (
    <>
      <div class="row">
        <div>
          <p class="row-label" id="guest-mail">
            {t('settings.guest-mail')}
          </p>
          <p class="row-hint" id="guest-mail-hint">
            {t('settings.guest-mail-hint')}
          </p>
        </div>
        <input
          class="switch"
          type="checkbox"
          role="switch"
          aria-labelledby="guest-mail"
          aria-describedby="guest-mail-hint"
          checked={on ?? true}
          disabled={on === undefined || busy}
          onChange={(event) => change(event.currentTarget)}
        />
      </div>
      {problem && (
        <p class="row-error" role="alert">
          {problem}
        </p>
      )}
    </>
  );
}
