// Development and E2E only (SPACE_HOST=fake): the Space hosts of every reader,
// in memory, for the whole server process. No PDS and no OAuth session: a
// reader of /dev/sign-in-as has neither. The PDS of a DID whose name holds
// `nospace` has no Spaces; every other PDS has them. Same rules as the
// reference PDS for what the server relies on: a create of an existing record
// or an update of a missing one fails the whole batch, and createSpace after
// deleteSpace gives an empty Space. getRepo gives JSON, not a STAR file.
import { createHash } from 'node:crypto';
import { fakeCid } from './public-repo.fake';
import { maxWrites, SpaceError, type RepoOp, type SpaceHost, type SpaceHosts } from './space-host';

// A call as an answer of the PDS: a throw becomes a rejection.
const answer = <T>(work: () => T) => new Promise<T>((resolve) => resolve(work()));

interface FakeSpace {
  live: boolean;
  records: Map<string, { cid: string; value: unknown }>;
  ops: RepoOp[];
}

export function fakeSpaceHosts(): SpaceHosts & { spaces: Map<string, FakeSpace> } {
  const spaces = new Map<string, FakeSpace>();
  let revs = 0;
  // Increasing, as TIDs are.
  const nextRev = () => `fake${String(++revs).padStart(9, '0')}`;

  function host(did: string): SpaceHost {
    const live = () => {
      const space = spaces.get(did);
      if (!space?.live) throw new SpaceError('refused', { error: 'SpaceNotFound' });
      return space;
    };
    const commit = (space: FakeSpace) => ({
      rev: space.ops.at(-1)?.rev ?? '',
      data: createHash('sha256')
        .update([...space.records].map(([key, { cid }]) => `${key}/${cid}`).sort().join('\n'))
        .digest('hex'),
    });
    return {
      createSpace: () =>
        answer(() => {
          const space = spaces.get(did);
          if (space?.live) return;
          spaces.set(did, { live: true, records: new Map(), ops: [] });
        }),
      applyWrites: (writes) =>
        answer(() => {
          const space = live();
          if (writes.length > maxWrites) throw new Error(`applyWrites takes at most ${maxWrites} writes`);
          for (const { action, collection, rkey } of writes) {
            const there = space.records.has(`${collection}/${rkey}`);
            if (action === 'create' && there) return { ok: false, error: 'RecordAlreadyExists' };
            if (action === 'update' && !there) return { ok: false, error: 'RecordNotFound' };
          }
          const rev = nextRev();
          return {
            ok: true,
            cids: writes.map((write) => {
              const key = `${write.collection}/${write.rkey}`;
              const prev = space.records.get(key)?.cid ?? null;
              if (write.action === 'delete') {
                space.records.delete(key);
                space.ops.push({ rev, collection: write.collection, rkey: write.rkey, cid: null, prev });
                return undefined;
              }
              const cid = fakeCid(write.value);
              space.records.set(key, { cid, value: write.value });
              space.ops.push({ rev, collection: write.collection, rkey: write.rkey, cid, prev, value: write.value });
              return cid;
            }),
          };
        }),
      listRepoOps: ({ since, cursor }) =>
        answer(() => {
          const space = live();
          if (cursor !== undefined) return { error: 'InvalidCursor' };
          return { ops: space.ops.filter((op) => since === undefined || op.rev > since), commit: commit(space) };
        }),
      getRepo: () =>
        answer(() => {
          const space = live();
          return new TextEncoder().encode(JSON.stringify(Object.fromEntries(space.records)));
        }),
      deleteSpace: () =>
        answer(() => {
          const space = live();
          space.live = false;
          space.records.clear();
          space.ops = [];
        }),
      registerSync: () =>
        answer(() => {
          const space = live();
          return { credential: `fake-credential-${did}`, spaceRev: commit(space).rev || undefined };
        }),
    };
  }

  return {
    spaces,
    capability: (did) => Promise.resolve(did.includes('nospace') ? 'no' : 'yes'),
    of: host,
  };
}
