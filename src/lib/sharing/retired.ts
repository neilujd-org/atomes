// The record collections that sharing by category wrote to the reader's public
// repo, before Profiles replaced it (ADR 0022, "At the deploy"). Nothing writes
// them any more: sharing.ts only deletes what it finds there. Reading Statuses
// and Follows are also published collections (published.ts), so a Public
// Profile may own records there.
// Plain data, with no import: the server and the OAuth scope read it.
export const retiredSharedCollections: readonly string[] = ['app.atomes.readingStatus', 'app.atomes.follow', 'app.atomes.label'];

// Only a Public Profile writes these now.
export const retiredLabelCollection = 'app.atomes.label';
