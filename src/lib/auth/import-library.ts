// "Import a Library" in Settings (ATO-185): sends an Atomes export file to the
// server (src/lib/server/account-import.ts), which merges it into the Library of
// the Account. The device learns the new records at its next sync.
import { t } from '../i18n/i18n';

export interface ImportReport {
  added: number;
  replaced: number;
  kept: number;
  skipped: number;
  skippedRecords: { collection: string; rkey: string }[];
  duplicates: { isbn: string; rkey: string }[];
  profile: 'added' | 'kept' | 'none';
  hiddenAdded: number;
  madePrivate: boolean;
}

const kinds = (): Record<string, string> => ({
  'app.atomes.copy': t('import.kind.copy'),
  'app.atomes.label': t('import.kind.label'),
  'app.atomes.loan': t('import.kind.loan'),
  'app.atomes.readingStatus': t('import.kind.readingStatus'),
  'app.atomes.follow': t('import.kind.follow'),
  'app.atomes.toBuy': t('import.kind.toBuy'),
  'app.atomes.goal': t('import.kind.goal'),
  'app.atomes.note': t('import.kind.note'),
  hidden: t('import.kind.hidden'),
  profile: t('import.kind.profile'),
});

// What Settings shows after an import: the lines of the report, in the reader's language.
export function reportLines(report: ImportReport): { summary: string[]; duplicates: string[]; skipped: string[] } {
  const summary = [t('import.counts', report.added, report.replaced, report.kept, report.skipped)];
  if (report.profile === 'added') summary.push(t('import.profile-added'));
  if (report.madePrivate) summary.push(t('import.profile-private'));
  if (report.hiddenAdded > 0) summary.push(t('import.hidden-added', report.hiddenAdded));
  return {
    summary,
    duplicates: report.duplicates.map(({ isbn }) => t('import.duplicate', isbn)),
    skipped: report.skippedRecords.map(({ collection, rkey }) => `${kinds()[collection] ?? t('import.kind.other')} ${rkey}`.trim()),
  };
}

export async function importLibrary(file: Blob, doFetch: (input: string, init?: RequestInit) => Promise<Response>): Promise<{ report: ImportReport } | { message: string }> {
  try {
    const response = await doFetch('/api/account/import', { method: 'POST', credentials: 'same-origin', body: file });
    if (response.status === 413) return { message: t('import.too-large') };
    if (!response.ok) return { message: t('import.failed') };
    return { report: (await response.json()) as ImportReport };
  } catch {
    return { message: t('import.failed') };
  }
}
