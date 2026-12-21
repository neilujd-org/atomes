import { beforeEach, describe, expect, test } from 'vitest';
import type { AccountId } from './accounts';
import { createGuests, type Guests } from './guests';
import { openDatabase } from './migrate';
import { librarySteps } from './migrations';

const julie = 'account-julie' as AccountId;
const paul = 'account-paul' as AccountId;
const lea = 'account-lea' as AccountId;
let guests: Guests;

beforeEach(() => {
  guests = createGuests(openDatabase(':memory:', librarySteps));
});

describe('Guests of a Private Profile', () => {
  test('a reader who asked is not a Guest until the owner accepts', () => {
    guests.ask(julie, paul);

    expect(guests.isGuest(julie, paul)).toBe(false);
    expect(guests.asked(julie, paul)).toBe(true);
    expect(guests.requests(julie)).toEqual([paul]);

    guests.accept(julie, paul);

    expect(guests.isGuest(julie, paul)).toBe(true);
    expect(guests.requests(julie)).toEqual([]);
    expect(guests.guests(julie)).toEqual([paul]);
  });

  test('accepting gives back the language the visitor asked in, and nothing without a request', () => {
    expect(guests.accept(julie, paul)).toBeUndefined();

    guests.ask(julie, paul, 'fr');
    guests.ask(julie, lea);

    expect(guests.accept(julie, paul)).toEqual({ language: 'fr' });
    expect(guests.accept(julie, lea)).toEqual({ language: null });
    expect(guests.accept(julie, paul)).toBeUndefined();
  });

  test('accepting needs a request: nobody becomes a Guest without asking', () => {
    guests.accept(julie, paul);

    expect(guests.isGuest(julie, paul)).toBe(false);
  });

  test('a removed Guest is a stranger again and can ask again', () => {
    guests.ask(julie, paul);
    guests.accept(julie, paul);
    guests.remove(julie, paul);

    expect(guests.isGuest(julie, paul)).toBe(false);
    expect(guests.asked(julie, paul)).toBe(false);

    guests.ask(julie, paul);
    expect(guests.requests(julie)).toEqual([paul]);
  });

  test('an ignored request leaves the list and stays Asked', () => {
    guests.ask(julie, paul);
    guests.ignore(julie, paul);
    guests.ask(julie, paul);

    expect(guests.requests(julie)).toEqual([]);
    expect(guests.asked(julie, paul)).toBe(true);
    expect(guests.isGuest(julie, paul)).toBe(false);
  });

  test('a blocked reader cannot ask again, and still sees Asked', () => {
    guests.ask(julie, paul);
    guests.block(julie, paul);
    guests.ask(julie, paul);

    expect(guests.requests(julie)).toEqual([]);
    expect(guests.asked(julie, paul)).toBe(true);
    expect(guests.isGuest(julie, paul)).toBe(false);
  });

  test('a blocked Guest stops being a Guest', () => {
    guests.ask(julie, paul);
    guests.accept(julie, paul);
    guests.block(julie, paul);

    expect(guests.isGuest(julie, paul)).toBe(false);
    expect(guests.guests(julie)).toEqual([]);
  });

  test('a Guest of one reader is not a Guest of another', () => {
    guests.ask(julie, paul);
    guests.accept(julie, paul);

    expect(guests.isGuest(lea, paul)).toBe(false);
    expect(guests.isGuest(julie, lea)).toBe(false);
  });
});

describe('the delete of an Account', () => {
  test('removes its Guests, requests and blocks, on both sides', () => {
    guests.ask(julie, paul);
    guests.accept(julie, paul);
    guests.ask(julie, lea);
    guests.ask(paul, lea);
    guests.block(paul, lea);
    guests.ask(lea, julie);

    guests.forget(paul);

    expect(guests.isGuest(julie, paul)).toBe(false);
    expect(guests.requests(julie)).toEqual([lea]);
    expect(guests.asked(paul, lea)).toBe(false);
    expect(guests.asked(lea, julie)).toBe(true);

    guests.forget(julie);
    guests.ask(lea, paul);
    expect(guests.asked(lea, julie)).toBe(false);
    expect(guests.requests(julie)).toEqual([]);
    expect(guests.requests(lea)).toEqual([paul]);
  });
});
