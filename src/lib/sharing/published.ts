// What a reader can publish with a Public Profile on their AT Protocol Account
// (ADR 0022, "Hosting"): the records the Profile shows, and the Profile record.
// Never `app.atomes.loan`, and no Label, Hidden mark, Guest or Gift Check
// setting: they have no collection here, so nothing can write them to the PDS.
// Plain data, with no import: the server and the OAuth scope read it.
export const publishedCollections: readonly string[] = [
  'app.atomes.copy',
  'app.atomes.readingStatus',
  'app.atomes.follow',
  'app.atomes.toBuy',
  'app.atomes.profile',
];

// What the reader publishes, as the server answers it (GET /api/publishing).
export interface PublishingState {
  // The switch.
  published: boolean;
  // Something has not reached the PDS yet: the server tries again.
  pending: boolean;
  // The OAuth session may write the published records. False: the reader signs in again first.
  canPublish: boolean;
  // An AT Protocol Account is linked.
  atproto: boolean;
  // The Audience is Public.
  public: boolean;
}
