// A BookHive library for BOOKHIVE_SOURCE=recorded (E2E, hand tests on the dev
// server): every handle or DID resolves to one fake AT Protocol Account whose
// repo holds three `buzz.bookhive.book` records, with no network. One Piece 56
// is a recorded Catalog answer, with a review; 9791099999993 is unknown to every source; the
// third has no ISBN. A built server never holds this file.
import type { BookhiveDeps } from './bookhive';

const did = 'did:plc:bookhivefake';
const pds = 'https://pds.bookhive.invalid';
const records = [
  {
    title: 'One Piece 56',
    authors: 'Eiichiro Oda',
    hiveId: 'bk_onepiece56',
    createdAt: '2026-03-01T09:00:00.000Z',
    status: 'buzz.bookhive.defs#finished',
    startedAt: '2026-03-01T00:00:00.000Z',
    finishedAt: '2026-03-04T00:00:00.000Z',
    stars: 8,
    owned: true,
    review: 'A long arc.\n<b>Worth it.</b>',
    previousReads: [{ finishedAt: '2024-07-14T00:00:00.000Z' }],
    identifiers: { hiveId: 'bk_onepiece56', isbn13: '9782723478991' },
  },
  {
    title: 'A book no source knows',
    authors: 'Nobody',
    hiveId: 'bk_unknown',
    createdAt: '2026-04-01T09:00:00.000Z',
    status: 'buzz.bookhive.defs#reading',
    review: 'Good so far.',
    identifiers: { hiveId: 'bk_unknown', isbn13: '9791099999993' },
  },
  {
    title: 'Le Petit Prince & <friends>',
    authors: 'Antoine de Saint-Exupéry',
    hiveId: 'bk_noisbn',
    createdAt: '2026-05-01T09:00:00.000Z',
    status: 'buzz.bookhive.defs#wantToRead',
  },
];

export const recordedBookhive: BookhiveDeps = {
  resolve: () => Promise.resolve({ did, pds }),
  fetch: () =>
    Promise.resolve(
      Response.json({ records: records.map((value, at) => ({ uri: `at://${did}/buzz.bookhive.book/3lfake${at}`, cid: 'bafyfake', value: { $type: 'buzz.bookhive.book', ...value } })) }),
    ),
};
