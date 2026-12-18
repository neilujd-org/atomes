// Gift Check on a Profile page, a Preact island (ADR 0022): a visitor types an
// ISBN, or scans it with the camera of Shelf Check, and learns one of four
// answers. The server decides everything: who may ask, the limits, the answer.
// Never a Reading Status, never who owns what else.
import { useRef, useState } from 'preact/hooks';
import { t } from '../lib/i18n/i18n';
import { giftAnswers, type GiftAnswer } from '../lib/library/gift-check';
import { readIsbn } from '../lib/library/ids';
import { IsbnCamera, useIsbnCamera } from './IsbnCamera';

// "In 3 h 20 min", "in 12 min": when the daily limit lets the visitor ask again.
function wait(seconds: number): string {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
}

type Result = { text: string; problem: boolean; answer?: GiftAnswer };

export default function GiftCheck({ link }: { link: string }) {
  const field = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>();
  const { camera, video, scan, stop } = useIsbnCamera({
    onIsbn: (isbn) => {
      setTyped(isbn);
      void ask(isbn);
    },
    onMisread: (text) => setResult({ text, problem: true }),
    onFailed: (text) => {
      setResult({ text, problem: true });
      field.current?.focus();
    },
  });

  async function ask(isbn: string) {
    if (busy) return;
    setBusy(true);
    setResult(undefined);
    try {
      const response = await fetch('/api/gift-check', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ link, isbn }),
      });
      const body = (await response.json().catch(() => ({}))) as { answer?: GiftAnswer; retryAfterSeconds?: number; problem?: string };
      if (response.ok && body.answer && giftAnswers.includes(body.answer)) setResult({ text: t(`gift.${body.answer}`), problem: false, answer: body.answer });
      else if (response.status === 429) setResult({ text: t('gift.limit', wait(body.retryAfterSeconds ?? 0)), problem: true });
      else if (response.status === 401) setResult({ text: t('gift.sign-in'), problem: true });
      else if (response.status === 403 || response.status === 404) setResult({ text: t('gift.unavailable'), problem: true });
      else if (body.problem) setResult({ text: t(`isbn.${body.problem}` as 'isbn.not-isbn'), problem: true });
      else setResult({ text: t('gift.failed'), problem: true });
    } catch {
      setResult({ text: t('gift.failed'), problem: true });
    } finally {
      setBusy(false);
    }
  }

  function submit(event: Event) {
    event.preventDefault();
    const read = readIsbn(typed);
    if ('problem' in read) return setResult({ text: t(`isbn.${read.problem}`), problem: true });
    void ask(read.isbn);
  }

  return (
    <section aria-labelledby="gift-check-title" class="gift-check">
      <h2 id="gift-check-title">{t('gift.title')}</h2>
      <p class="quiet">{t('gift.hint')}</p>
      <IsbnCamera
        camera={camera}
        video={video}
        onScan={() => {
          setResult(undefined);
          void scan();
        }}
        onStop={stop}
      />
      <form class="gift-check-form" onSubmit={submit} noValidate>
        <label class="gift-check-field">
          <span class="label">{t('add.isbn')}</span>
          <input ref={field} class="field" inputMode="numeric" autoComplete="off" maxLength={20} value={typed} onInput={(event) => setTyped(event.currentTarget.value)} />
        </label>
        <button class="button" type="submit" disabled={busy}>
          {t('gift.check')}
        </button>
      </form>
      <p class={result?.problem ? 'row-error' : 'gift-check-answer'} role={result?.problem ? 'alert' : 'status'} data-answer={result?.answer}>
        {result?.text}
      </p>
    </section>
  );
}
