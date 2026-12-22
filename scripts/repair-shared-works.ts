// Repairs the reader records that name a Work the Catalog dropped because a
// source gave it to several Volume numbers (ADR 0010, amendments 2026-11-14
// and 2026-11-21; src/lib/server/repair-shared-works.ts). The server already
// runs this repair at its first health check after each start
// (src/lib/server/start-up.ts): use the script to see, with --dry-run, which
// Labels it lists, with their names. Runs again with no
// change. `node scripts/repair-shared-works.ts` in the Docker image, which has
// Node and no Bun; `bun scripts/repair-shared-works.ts` on a laptop.
//
// Usage: node scripts/repair-shared-works.ts [--dry-run]
// It opens library.sqlite and catalog.sqlite in DATA_DIR (`data/` by default)
// and asks no source.
import { repairSharedWorks } from '../src/lib/server/repair-shared-works.ts';

const dryRun = process.argv.includes('--dry-run');
const dir = process.env.DATA_DIR?.trim() || 'data';
const repairs = repairSharedWorks(dir, { dryRun });

console.log(dryRun ? 'Dry run: nothing is written.' : 'Repaired.');
if (repairs.length === 0) console.log('No reader record names a dropped Work.');
for (const { account, counts, labels, notesLeft } of repairs) {
  console.log(
    `Account ${account}: ${counts.readingStatuses} Reading Statuses moved, ${counts.copies} Copies changed, ` +
      `${counts.labels} Labels listed, ${counts.notes} Private Notes moved`,
  );
  for (const label of labels) console.log(`  Label ${label.rkey} "${label.name}": ${label.works.join(', ')}`);
  for (const rkey of notesLeft) console.log(`  Private Note on ${rkey}: too long to join the note of its new Work, left in place`);
}
