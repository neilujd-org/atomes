// The Space line of Settings "Your data" (ADR 0024), a Preact island mounted
// only with SPACES=on. /api/account/space says which line: "copy" when the PDS
// of the linked AT Protocol Account has Spaces, "link" with no linked one,
// "none" (or any failure) shows nothing. "Copy to my Space" has no button yet:
// the copy comes with SpaceSync, and the hint says so.
import { useEffect, useState } from 'preact/hooks';
import { t } from '../lib/i18n/i18n';

type Line = 'copy' | 'link' | 'none';

export default function SpaceLine() {
  const [line, setLine] = useState<Line>('none');
  useEffect(() => {
    fetch('/api/account/space', { cache: 'no-store', credentials: 'same-origin' })
      .then(async (response) => (response.ok ? ((await response.json()) as { line: Line }).line : 'none'))
      .then(setLine, () => setLine('none'));
  }, []);
  if (line === 'none') return null;
  return (
    <div class="row" data-space-line={line}>
      <div>
        <p class="row-label">{t(line === 'copy' ? 'space.copy' : 'space.link')}</p>
        {line === 'copy' && <p class="row-hint">{t('space.copy-hint')}</p>}
      </div>
    </div>
  );
}
