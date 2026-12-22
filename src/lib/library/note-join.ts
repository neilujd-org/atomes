// Two Private Notes of one Work (ADR 0010, amendment ATO-238): when the Catalog
// drops a Work (repair-shared-works.ts) or the reader moves a typed book
// (move-typed.ts), two Works can become one. Node runs it in the Docker image
// with type stripping alone: no import.

// The `maxGraphemes` of `text` in the lexicon.
export const longestNote = 10000;

// Characters as the reader sees them (the lexicon counts graphemes too).
export function noteLength(text: string): number {
  return [...new Intl.Segmenter().segment(text)].length;
}

// The note that stays, then the one that arrives, with an empty line between,
// so no text is lost. The same text once, and a join done before (a move
// stopped before its delete) is not done again. Undefined when the two
// together are over the limit: the caller then leaves the arriving note where it is.
export function joinNoteTexts(staying: string, arriving: string): string | undefined {
  if (staying === arriving || staying.endsWith(`\n\n${arriving}`)) return staying;
  const text = `${staying}\n\n${arriving}`;
  return noteLength(text) <= longestNote ? text : undefined;
}
