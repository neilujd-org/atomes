// A calendar day as the records hold it: the day on the reader's device, written as midnight UTC (ADR 0019).
export function dayOf(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T00:00:00.000Z`;
}

// A calendar day that exists, as `YYYY-MM-DD`: a reported release day, the
// `--day` of the nightly watch. Node runs it too (scripts/watch.ts): no import.
export const isDay = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

// Today on the reader's device, `YYYY-MM-DD`.
export function deviceToday(now: Date = new Date()): string {
  return dateFieldValue(dayOf(now));
}

// The value of a date field (`YYYY-MM-DD`) for a stored day; empty for no day.
export function dateFieldValue(stored: string | undefined): string {
  return stored?.slice(0, 10) ?? '';
}

// The stored day of a date field value; no day when the field is empty.
export function storedDay(value: string): string | undefined {
  return value ? `${value}T00:00:00.000Z` : undefined;
}

// A release day (`YYYY-MM-DD`), as `language` writes it (New & upcoming, Release Reports).
export function releaseDayText(day: string, language: string): string {
  return new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
}

// A day (`YYYY-MM-DD`) in full, as `language` writes it: the day the BnF gave a cover.
export function longDayText(day: string, language: string): string {
  return new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
}
