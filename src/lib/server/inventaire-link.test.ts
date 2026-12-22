// The link of an Admin to their Inventaire account (ATO-202): only the
// session cookie, sealed, and gone with the Account or the Admin role.
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { createAccounts, type Accounts } from './accounts';
import { createInventaireLinks, type InventaireLinks } from './inventaire-link';
import { openDatabase } from './migrate';
import { librarySteps } from './migrations';
import { createRoles } from './roles';
import { secretBox } from './secret-box';

let dir: string;
let db: DatabaseSync;
let accounts: Accounts;
let links: InventaireLinks;
const session = { username: 'atomes-admin', cookie: 'inventaire:session=s1; inventaire:session.sig=sig-s1' };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'atomes-link-'));
  db = openDatabase(join(dir, 'library.sqlite'), librarySteps);
  accounts = createAccounts(openDatabase(join(dir, 'library.sqlite'), librarySteps));
  links = createInventaireLinks(db, secretBox(randomBytes(32)));
});
afterEach(() => {
  accounts.close();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('keeps the session of each Admin apart, with the cookie sealed in the file', () => {
  const alice = accounts.ofDid('did:plc:alice');
  createRoles(db).grant(alice, null);
  links.set(alice, session);

  expect(links.get(alice)).toEqual(session);
  expect(links.get(accounts.ofDid('did:plc:bob'))).toBeUndefined();
  expect(JSON.stringify(db.prepare('select * from inventaire_link').all())).not.toContain('sig-s1');
});

test('Unlink, a deleted Account and a revoked Admin role delete it', () => {
  const [alice, bob, carol] = ['alice', 'bob', 'carol'].map((name) => accounts.ofDid(`did:plc:${name}`));
  const roles = createRoles(db);
  for (const each of [alice, bob, carol]) {
    roles.grant(each, null);
    links.set(each, session);
  }

  expect(links.remove(alice)).toBe(true);
  accounts.forget(bob);
  roles.revoke(carol, null);

  expect([alice, bob, carol].map((each) => links.get(each))).toEqual([undefined, undefined, undefined]);
});

test('keeps no session for an Account that lost the Admin role during the sign-in', () => {
  const [alice, bob] = ['alice', 'bob'].map((name) => accounts.ofDid(`did:plc:${name}`));
  createRoles(db).grant(alice, null);

  expect(links.set(alice, session)).toBe(true);
  expect(links.set(bob, session)).toBe(false);
  expect(links.get(bob)).toBeUndefined();
});
