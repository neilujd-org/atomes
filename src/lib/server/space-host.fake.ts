// Development and E2E only (SPACE_HOST=fake): the Space hosts of every reader,
// in memory, for the whole server process. No PDS and no OAuth session: a
// reader of /dev/sign-in-as has neither. The PDS of a DID whose name holds
// `nospace` has no Spaces; every other PDS has them. Same rules as the
// reference PDS for what the server relies on: a batch applies in order, and a
// create of a record that is there, or an update or a delete of one that is
// not, fails the whole batch; a Space has no repo until its first write, and
// deleteSpace removes it. getRepo gives JSON, not a STAR file.
import { createHash } from 'node:crypto';
import { fakeCid } from './public-repo.fake';
import { maxWrites, SpaceError, type RepoOp, type SpaceHost, type SpaceHosts } from './space-host';

// A call as an answer of the PDS: a throw becomes a rejection.
const answer = <T>(work: () => T) => new Promise<T>((resolve) => resolve(work()));

type Records = Map<string, { cid: string; value: unknown }>;

// `repo`: none before the first write, and none after deleteSpace.
interface FakeSpace {
  live: boolean;
  repo?: { records: Records; ops: RepoOp[] };
}

export function fakeSpaceHosts(): SpaceHosts {
  const spaces = new Map<string, FakeSpace>();
  let revs = 0;
  // Increasing, as TIDs are.
  const nextRev = () => `fake${String(++revs).padStart(9, '0')}`;
  const refused = (error: string) => new SpaceError('refused', { error });

  function host(did: string): SpaceHost {
    const live = () => {
      const space = spaces.get(did);
      if (!space?.live) throw refused('SpaceNotFound');
      return space;
    };
    // Reads: RepoNotFound for a Space with no write yet, as for a deleted one.
    const repo = () => {
      const found = spaces.get(did)?.repo;
      if (!found) throw refused('RepoNotFound');
      return found;
    };
    const commit = ({ records, ops }: NonNullable<FakeSpace['repo']>) => ({
      rev: ops.at(-1)?.rev ?? '',
      data: createHash('sha256')
        .update([...records].map(([key, { cid }]) => `${key}/${cid}`).sort().join('\n'))
        .digest('hex'),
    });
    return {
      createSpace: () =>
        answer(() => {
          if (!spaces.get(did)?.live) spaces.set(did, { live: true });
        }),
      applyWrites: (writes) =>
        answer(() => {
          const space = live();
          if (writes.length > maxWrites) throw new Error(`applyWrites takes at most ${maxWrites} writes`);
          // In order, on a copy: the Space changes only when every write is right.
          const records: Records = new Map(space.repo?.records);
          const rev = nextRev();
          const ops: RepoOp[] = [];
          const cids: (string | undefined)[] = [];
          for (const write of writes) {
            const key = `${write.collection}/${write.rkey}`;
            const prev = records.get(key)?.cid ?? null;
            if (write.action === 'create' && prev) return { ok: false, error: 'RecordAlreadyExists' };
            if (write.action !== 'create' && !prev) return { ok: false, error: 'RecordNotFound' };
            if (write.action === 'delete') {
              records.delete(key);
              ops.push({ rev, collection: write.collection, rkey: write.rkey, cid: null, prev });
              cids.push(undefined);
            } else {
              const cid = fakeCid(write.value);
              records.set(key, { cid, value: write.value });
              ops.push({ rev, collection: write.collection, rkey: write.rkey, cid, prev, value: write.value });
              cids.push(cid);
            }
          }
          space.repo = { records, ops: [...(space.repo?.ops ?? []), ...ops] };
          return { ok: true, cids };
        }),
      listRepoOps: ({ since, cursor }) =>
        answer(() => {
          const { records, ops } = repo();
          if (cursor !== undefined) return { error: 'InvalidCursor' };
          // The value only on the newest op of each record, as the PDS gives it.
          const newest = new Map(ops.map((op, index) => [`${op.collection}/${op.rkey}`, index]));
          return {
            ops: ops.flatMap(({ value, ...op }, index) =>
              since !== undefined && op.rev <= since ? [] : [newest.get(`${op.collection}/${op.rkey}`) === index && value !== undefined ? { ...op, value } : op],
            ),
            commit: commit({ records, ops }),
          };
        }),
      getRepo: () => answer(() => new TextEncoder().encode(JSON.stringify(Object.fromEntries(repo().records)))),
      deleteSpace: () =>
        answer(() => {
          const space = spaces.get(did);
          if (!space) throw refused('SpaceNotFound');
          space.live = false;
          space.repo = undefined;
        }),
      registerSync: () =>
        answer(() => {
          const space = spaces.get(did);
          if (!space) throw refused('SpaceNotFound');
          if (!space.live) throw refused('SpaceDeleted');
          return { credential: `fake-credential-${did}`, spaceRev: space.repo?.ops.at(-1)?.rev };
        }),
    };
  }

  return {
    capability: (did) => Promise.resolve(did.includes('nospace') ? 'no' : 'yes'),
    of: host,
  };
}
