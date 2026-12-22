// The Reading Statuses this app writes (reading-status.ts). On its own, so
// that Node can load the New rule (new-volumes.ts) with type stripping alone.
export const statuses = ['unread', 'reading', 'paused', 'read', 'abandoned'] as const;
export type Status = (typeof statuses)[number];

// The lexicon leaves `status` open (knownValues), so a newer app can write a
// value this one does not know: it shows as reading, and the record stays as
// saved until the reader picks another status (ADR 0010).
export function knownStatus(status: string): Status {
  return statuses.find((each) => each === status) ?? 'reading';
}
