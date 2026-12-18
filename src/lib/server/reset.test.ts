import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { createAccounts } from './accounts';
import { openDatabase } from './migrate';
import { authSteps, librarySteps } from './migrations';
import { emptyDatabases, resetRefusal } from './reset';

describe('emptyDatabases', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'atomes-reset-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function fill(name: string, rows: number) {
    const db = new DatabaseSync(join(dir, name));
    db.exec('create table thing (id integer primary key); pragma user_version = 3');
    for (let i = 0; i < rows; i++) db.prepare('insert into thing default values').run();
    db.close();
  }

  function state(name: string) {
    const db = new DatabaseSync(join(dir, name));
    const result = {
      rows: (db.prepare('select count(*) as n from thing').get() as { n: number }).n,
      version: (db.prepare('pragma user_version').get() as { user_version: number }).user_version,
    };
    db.close();
    return result;
  }

  test('empties every table and keeps the tables and the schema version', () => {
    fill('auth.sqlite', 2);
    fill('library.sqlite', 3);
    fill('catalog.sqlite', 4);

    expect(emptyDatabases(dir, { keepCatalog: false })).toEqual([
      { file: join(dir, 'auth.sqlite'), rows: 2 },
      { file: join(dir, 'library.sqlite'), rows: 3 },
      { file: join(dir, 'catalog.sqlite'), rows: 4 },
    ]);
    expect(state('library.sqlite')).toEqual({ rows: 0, version: 3 });
    expect(state('catalog.sqlite')).toEqual({ rows: 0, version: 3 });
  });

  test('keeps the migration version of library.sqlite and auth.sqlite', () => {
    const accounts = createAccounts(openDatabase(join(dir, 'library.sqlite'), librarySteps));
    openDatabase(join(dir, 'auth.sqlite'), authSteps(accounts)).close();
    accounts.close();

    emptyDatabases(dir, { keepCatalog: true });

    for (const [name, steps] of [
      ['library.sqlite', librarySteps.length],
      ['auth.sqlite', authSteps(accounts).length],
    ] as const) {
      const db = new DatabaseSync(join(dir, name));
      expect(db.prepare('pragma user_version').get()).toEqual({ user_version: steps });
      db.close();
    }
  });

  test("empties the reader's pending PDS delete and sharing notice with the Library", () => {
    const file = join(dir, 'library.sqlite');
    const account = createAccounts(openDatabase(file, librarySteps)).ofDid('did:plc:owner');
    const db = new DatabaseSync(file);
    db.prepare('insert into sharing_pending (account) values (?)').run(account);
    db.prepare("insert into account_setting (account, name) values (?, 'sharing-ended-notice')").run(account);
    const counts = () => ['sharing_pending', 'account_setting'].map((table) => (db.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n);
    expect(counts()).toEqual([1, 1]);

    emptyDatabases(dir, { keepCatalog: true });

    expect(counts()).toEqual([0, 0]);
    db.close();
  });

  test('--keep-catalog keeps the Catalog; a missing file is skipped', () => {
    fill('library.sqlite', 1);
    fill('catalog.sqlite', 4);

    expect(emptyDatabases(dir, { keepCatalog: true })).toEqual([{ file: join(dir, 'library.sqlite'), rows: 1 }]);
    expect(state('catalog.sqlite').rows).toBe(4);
  });

  test('empties a parent table before its children, as Node checks foreign keys', () => {
    const db = new DatabaseSync(join(dir, 'catalog.sqlite'));
    db.exec(`
      create table series (n integer primary key);
      create table volume (series integer not null references series (n));
      insert into series values (1);
      insert into volume values (1);
    `);
    db.close();

    expect(emptyDatabases(dir, { keepCatalog: false })).toEqual([{ file: join(dir, 'catalog.sqlite'), rows: 2 }]);
  });

  test('an open connection of the server sees the empty store', () => {
    fill('library.sqlite', 2);
    const server = new DatabaseSync(join(dir, 'library.sqlite'));

    emptyDatabases(dir, { keepCatalog: false });

    expect(server.prepare('select count(*) as n from thing').get()).toEqual({ n: 0 });
    server.close();
  });
});

describe('resetRefusal', () => {
  const built = { NODE_ENV: 'production' };
  const no = { production: false };

  test.each([
    ['a laptop', {}],
    ['staging', { ...built, APP_ENV: 'staging' }],
    ['a pull request preview', { ...built, APP_ENV: 'staging', COOLIFY_BRANCH: 'pull/34/head' }],
  ])('%s may reset', (_, env) => {
    expect(resetRefusal(env, no)).toBeUndefined();
  });

  test('production needs --production', () => {
    expect(resetRefusal({ ...built, APP_ENV: 'production' }, no)).toMatch(/^APP_ENV is production: add --production/);
    expect(resetRefusal({ ...built, APP_ENV: 'production' }, { production: true })).toBeUndefined();
  });

  test('a built image with no APP_ENV is refused, even with --production', () => {
    expect(resetRefusal(built, { production: true })).toMatch(/^APP_ENV is not set/);
  });
});
