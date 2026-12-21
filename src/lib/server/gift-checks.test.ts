import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, test } from 'vitest';
import type { AccountId } from './accounts';
import { createGiftChecks, dailyTotal, dailyVisitor, type GiftChecks } from './gift-checks';
import { openDatabase } from './migrate';
import { librarySteps } from './migrations';

const julie = 'account-julie' as AccountId;
const paul = 'account-paul' as AccountId;
const noon = Date.UTC(2026, 11, 10, 12);
let now = noon;
let checks: GiftChecks;
const db = () => openDatabase(':memory:', librarySteps);

beforeEach(() => {
  now = noon;
  checks = createGiftChecks({ db: db(), now: () => now });
});

describe('the limits of Gift Check', () => {
  test('the 11th check of one visitor on one Profile is refused, and says when to try again', () => {
    for (let n = 0; n < dailyVisitor; n++) expect(checks.take(julie, 'ip:1.2.3.4')).toEqual({ allowed: true });

    const refused = checks.take(julie, 'ip:1.2.3.4');

    expect(refused).toEqual({ allowed: false, retryAfterSeconds: 12 * 3600 });
  });

  test('another visitor, another Profile and the next day have their own 10 checks', () => {
    for (let n = 0; n < dailyVisitor; n++) checks.take(julie, 'ip:1.2.3.4');

    expect(checks.take(julie, 'ip:5.6.7.8').allowed).toBe(true);
    expect(checks.take(paul, 'ip:1.2.3.4').allowed).toBe(true);
    now += 12 * 3600 * 1000;
    expect(checks.take(julie, 'ip:1.2.3.4').allowed).toBe(true);
  });

  test('the 101st check of the day on one Profile is refused, whoever asks', () => {
    for (let n = 0; n < dailyTotal; n++) expect(checks.take(julie, `ip:10.0.0.${Math.floor(n / dailyVisitor)}`).allowed).toBe(true);

    expect(checks.take(julie, 'ip:9.9.9.9').allowed).toBe(false);
    expect(checks.take(paul, 'ip:9.9.9.9').allowed).toBe(true);
  });

  test('a refused check does not use up the daily total', () => {
    for (let n = 0; n < dailyVisitor + 5; n++) checks.take(julie, 'ip:1.2.3.4');

    expect(checks.count(julie)).toBe(dailyVisitor);
  });

  test('a restart keeps the counts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gift-check-'));
    const file = join(dir, 'library.sqlite');
    const first = createGiftChecks({ db: openDatabase(file, librarySteps), now: () => now });
    for (let n = 0; n < dailyVisitor; n++) first.take(julie, 'account:paul');

    const second = createGiftChecks({ db: openDatabase(file, librarySteps), now: () => now });

    expect(second.take(julie, 'account:paul').allowed).toBe(false);
    expect(second.count(julie)).toBe(dailyVisitor);
  });
});

describe('the count of the last 30 days', () => {
  test('covers the last 30 days only', () => {
    checks.take(julie, 'ip:1');
    now += 29 * 24 * 3600 * 1000;
    checks.take(julie, 'ip:1');

    expect(checks.count(julie)).toBe(2);

    now += 24 * 3600 * 1000;

    expect(checks.count(julie)).toBe(1);
  });

  test('stores no ISBN and no visitor: only a hash, for the day', () => {
    const database = db();
    const store = createGiftChecks({ db: database, now: () => now });
    store.take(julie, 'ip:203.0.113.7');

    const stored = JSON.stringify([database.prepare('select * from gift_check_use').all(), database.prepare('select * from gift_check_day').all()]);
    expect(stored).not.toContain('203.0.113.7');
    expect(database.prepare('select * from gift_check_day').all()).toEqual([{ profile: julie, day: '2026-12-10', count: 1 }]);

    now += 24 * 3600 * 1000;
    store.take(julie, 'ip:203.0.113.8');
    expect(database.prepare('select count(*) as n from gift_check_use').get()).toEqual({ n: 1 });
  });

  test('an Account delete forgets the Profile counts', () => {
    checks.take(julie, 'ip:1');
    checks.take(paul, 'ip:1');
    checks.forget(julie);

    expect(checks.count(julie)).toBe(0);
    expect(checks.count(paul)).toBe(1);
  });
});
