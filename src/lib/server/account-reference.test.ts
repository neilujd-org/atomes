import { expect, test } from 'vitest';
import { accountReference, accountReferences } from './account-reference';

// Fixed Account IDs: random ones could share a Reference by chance.
const account = 'bd1325c2-1f4c-44c1-a1e5-7d7f40c4243d'; // A-Q4UH37
const other = '986cca3b-436a-4caa-b4d4-aae3794f66e1'; // A-WLLYR3

test('an Account Reference is A- and 6 base32 characters, the same each time, and differs between Accounts', () => {
  expect(accountReference(account)).toMatch(/^A-[A-Z2-7]{6}$/);
  expect(accountReference(account)).toBe(accountReference(account));
  expect(accountReference(other)).not.toBe(accountReference(account));
});

test('it is the first characters of the base32 SHA-256 of the Account ID', () => {
  // SHA-256 of "" starts e3 b0 c4 42 98: base32 "4OYMIQ".
  expect(accountReference('')).toBe('A-4OYMIQ');
});

test('two Accounts with the same 6 characters both show 8; the others keep 6', () => {
  // Both start A-RDGW4I; with 8 characters they are A-RDGW4IJO and A-RDGW4ISG.
  const pair = ['a1843f37-f888-4019-8a15-e3b4e3022146', '2911c2fb-5de0-469f-b57b-7bded3807196'];

  const references = accountReferences([...pair, account]);

  expect(references.get(pair[0])).toBe('A-RDGW4IJO');
  expect(references.get(pair[1])).toBe('A-RDGW4ISG');
  expect(references.get(account)).toBe('A-Q4UH37');
});
