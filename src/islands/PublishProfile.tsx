// "Also publish on my AT Protocol Account", in the Profile group of Settings, a
// Preact island (ADR 0022, "Hosting"). It shows only when the Audience is
// Public and an AT Protocol Account is linked. The server writes and deletes the
// records on the PDS (src/lib/server/publishing.ts) and refuses the switch
// itself when either condition is false; this file only renders and asks.
// Turning it on asks first: everything published is public to the whole network
// and a delete is only a request. Turning it off warns the same way.
// A session signed in for the identity only (ATO-76) may not write: confirming
// then sends the reader to their PDS for the permission, and this tab publishes
// when it comes back with it (`afterConsent`), with no second tap.
import { useEffect, useRef, useState } from 'preact/hooks';
import { checkedAccount } from '../lib/auth/server-client';
import { t } from '../lib/i18n/i18n';
import { toast } from '../lib/toast';
import type { PublishingState } from '../lib/sharing/published';
import { publishingClient, type PublishingAnswer, type PublishingClient } from '../lib/sharing/publishing-client';

// Back to the PDS of the linked AT Protocol Account, which asks for the
// permission to write, then back to Settings (POST /oauth/link with no handle).
function signInAgain() {
  const form = document.createElement('form');
  form.method = 'post';
  form.action = '/oauth/link';
  document.body.append(form);
  form.submit();
}

// The reader confirmed "Publish" and went to their PDS for the permission. In
// this tab only; read and dropped at the next load. It holds the Account that
// confirmed and the time the confirm ends: a reader who never came back must
// not publish later, and never for another Account signed in in this tab.
const afterConsent = 'atomes.publish-after-consent';
const roundTrip = 10 * 60_000;
interface Consent {
  account: string;
  until: number;
}

function confirmedFor(account: string | undefined): boolean {
  const saved = sessionStorage.getItem(afterConsent);
  if (saved === null) return false;
  sessionStorage.removeItem(afterConsent);
  try {
    const consent = JSON.parse(saved) as Partial<Consent>;
    return account !== undefined && consent.account === account && typeof consent.until === 'number' && Date.now() < consent.until;
  } catch {
    return false;
  }
}

// Settings asks this before its "AT Protocol account linked" toast: back from
// a consent, this island tells what the reader asked for, "Published".
export function publishAfterConsentWaits(): boolean {
  return sessionStorage.getItem(afterConsent) !== null;
}

const signedInAccount = async () => (await checkedAccount())?.id;

// One client for the page: a new one each render would restart the load effect, which sets the state of Settings, which renders again.
const liveClient = publishingClient();

export default function PublishProfileIsland(props: { reload: number; onState: (state: PublishingState | undefined) => void }) {
  return <PublishProfile client={liveClient} signInAgain={signInAgain} account={signedInAccount} {...props} />;
}

export function PublishProfile({
  client,
  signInAgain,
  account,
  reload,
  onState,
}: {
  client: PublishingClient;
  signInAgain: () => void;
  // The id of the Account signed in.
  account: () => Promise<string | undefined>;
  // Changes when the Profile was saved: the Audience may have changed.
  reload: number;
  onState: (state: PublishingState | undefined) => void;
}) {
  const [state, setState] = useState<PublishingState>();
  const [needsConsent, setNeedsConsent] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  // What the dialog asks: turn on, or turn off.
  const [asked, setAsked] = useState<'on' | 'off'>();
  const dialog = useRef<HTMLDialogElement>(null);

  async function run(ask: () => Promise<PublishingAnswer>): Promise<PublishingState | undefined> {
    setBusy(true);
    setProblem(undefined);
    try {
      const answer = await ask();
      if ('state' in answer) {
        setState(answer.state);
        onState(answer.state);
        setNeedsConsent(answer.state.atproto && answer.state.public && !answer.state.canPublish);
        return answer.state;
      } else if ('needsConsent' in answer) setNeedsConsent(true);
      else if ('signedOut' in answer) setProblem(t('auth.session-ended'));
      else if ('unreachable' in answer) setProblem(t('publish.unreachable'));
      else if ('refused' in answer) setProblem(t('publish.refused'));
      else setProblem(t('publish.failed'));
    } catch {
      setProblem(t('publish.failed'));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void (async () => {
      const loaded = await run(() => client.load());
      if (!publishAfterConsentWaits()) return;
      // Back from the PDS in time, as the same Account: publish only when the permission came with it.
      if (!confirmedFor(await account().catch(() => undefined)) || !loaded?.canPublish || !loaded.public || loaded.published) return;
      if ((await run(() => client.setPublished(true)))?.published) toast(t('publish.published'));
    })();
  }, [client, account, reload]);

  if (!state || !state.atproto || (!state.public && !state.published)) return problem ? <p class="row-error" role="alert">{problem}</p> : null;

  // The switch stays where it was until the dialog is answered and the server answers.
  function toggle(switchInput: HTMLInputElement) {
    setAsked(switchInput.checked ? 'on' : 'off');
    switchInput.checked = !switchInput.checked;
    dialog.current?.showModal();
  }

  function answer(confirmed: boolean) {
    dialog.current?.close();
    const kind = asked;
    setAsked(undefined);
    if (!confirmed || !kind) return;
    if (kind === 'on' && needsConsent) {
      void (async () => {
        const id = await account().catch(() => undefined);
        if (id) sessionStorage.setItem(afterConsent, JSON.stringify({ account: id, until: Date.now() + roundTrip } satisfies Consent));
        signInAgain();
      })();
    } else void run(() => client.setPublished(kind === 'on'));
  }

  return (
    <div class="sharing publish">
      <div class="row sharing-row">
        <div>
          <p class="row-label" id="publish-switch">
            {t('publish.title')}
          </p>
          <p class="row-hint" id="publish-state">
            {t(state.published ? 'publish.on' : 'publish.off')}
          </p>
        </div>
        <input
          class="switch"
          type="checkbox"
          role="switch"
          aria-labelledby="publish-switch"
          aria-describedby="publish-state"
          checked={state.published}
          // Turning on with no permission goes to the PDS first (answer); turning off needs none.
          disabled={busy || (!state.public && !state.published)}
          onChange={(event) => toggle(event.currentTarget)}
        />
      </div>
      <p class="row-hint">{t('publish.hint')}</p>
      {needsConsent && state.published && (
        <div class="sharing-note">
          <p class="row-hint">{t('publish.consent')}</p>
          <button class="button" type="button" onClick={signInAgain}>
            {t('publish.sign-in-again')}
          </button>
        </div>
      )}
      {state.pending && (
        <div class="sharing-note">
          <p class="row-hint">{t('publish.pending')}</p>
          <button class="button" type="button" disabled={busy} onClick={() => void run(() => client.sync())}>
            {t('publish.retry')}
          </button>
        </div>
      )}
      {problem && (
        <p class="row-error" role="alert">
          {problem}
        </p>
      )}
      {/* Cancel comes first, so the dialog focuses it. */}
      <dialog ref={dialog} class="confirm" aria-labelledby="publish-confirm-title" aria-describedby="publish-confirm-text" onClose={() => setAsked(undefined)}>
        <h2 class="confirm-title" id="publish-confirm-title">
          {t(asked === 'off' ? 'publish.stop-title' : 'publish.confirm-title')}
        </h2>
        <p class="confirm-text" id="publish-confirm-text">
          {t(asked === 'off' ? 'publish.stop-text' : 'publish.confirm-text')}
        </p>
        {asked === 'on' && needsConsent && <p class="confirm-text">{t('publish.confirm-consent')}</p>}
        <div class="confirm-actions">
          <button class="button" type="button" onClick={() => answer(false)}>
            {t('publish.cancel')}
          </button>
          <button class="button button-main" type="button" onClick={() => answer(true)}>
            {t(asked === 'off' ? 'publish.stop' : 'publish.confirm')}
          </button>
        </div>
      </dialog>
    </div>
  );
}
