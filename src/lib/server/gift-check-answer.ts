// The answer of Gift Check for one ISBN on the Library of an Account: loads
// the records, asks the Catalog only what it already stores (a visitor makes
// it ask no source), computes To Buy from the Followed Series, and gives the
// pure rule (library/gift-check.ts) what it needs. Never the Reading Status.
import type { Edition } from '../catalog/catalog';
import { copyCollection, type Copy } from '../library/copy';
import { followCollection, type Follow } from '../library/follow';
import { giftAnswer, type GiftAnswer } from '../library/gift-check';
import type { HiddenMarks } from '../library/hidden';
import { labelCollection, type Label } from '../library/label';
import type { Library } from '../library/model';
import { askCollected } from '../library/series';
import { toBuyCollection, toBuyList, type ToBuy } from '../library/to-buy';
import type { AccountId } from './accounts';

export interface GiftAnswerDeps {
  records(account: AccountId, collection: string): { rkey: string; value: unknown }[];
  marks(account: AccountId): HiddenMarks;
  // The Edition the Catalog stores, no source asked.
  stored(isbn: string): Edition | undefined;
  // The Volumes the Catalog knows of the Edition Line of `anchor`, no source asked.
  volumes(anchor: Edition): Promise<Edition[]>;
}

export async function answerGiftCheck(deps: GiftAnswerDeps, account: AccountId, isbn: string): Promise<GiftAnswer> {
  const saved = <T>(collection: string) => deps.records(account, collection).map(({ rkey, value }) => ({ rkey, value: value as T }));
  const library: Library = { copies: saved<Copy>(copyCollection), readingStatuses: [], follows: saved<Follow>(followCollection), loans: [], toBuy: saved<ToBuy>(toBuyCollection) };
  const editions = new Map<string, Edition>();
  const keep = (wanted: string) => {
    const edition = deps.stored(wanted);
    if (edition) editions.set(wanted, edition);
  };
  for (const { value } of library.copies) keep(value.isbn);
  for (const { value } of library.toBuy) keep(value.isbn);
  for (const { value } of library.follows) keep(value.anchorIsbn);
  keep(isbn);
  const lines = new Map<string, Edition[]>();
  const followed = library.follows.filter(({ value }) => value.status === 'following').map(({ value }) => value);
  await askCollected(followed, library, lines, editions, {
    volumes: async (anchor) => {
      const edition = deps.stored(anchor);
      return edition ? deps.volumes(edition) : undefined;
    },
    editions: (isbns) =>
      Promise.resolve(
        new Map(
          isbns.flatMap((each) => {
            const edition = deps.stored(each);
            return edition ? [[each, edition] as const] : [];
          }),
        ),
      ),
  }).catch(() => undefined);
  // The language only sorts the list: no answer depends on it.
  const computed = new Set(toBuyList(library, lines, editions, 'en').followed.map((item) => item.isbn));
  return giftAnswer(isbn, editions.get(isbn), library, { editions, marks: deps.marks(account), labels: saved<Label>(labelCollection), computed });
}
