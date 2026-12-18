import { describe, expect, test } from 'vitest';
import type { AccountId } from './accounts';
import { openDatabase } from './migrate';
import { librarySteps } from './migrations';
import { createSharingNotice, handleSharingNoticeRequest } from './sharing-notice';

const reader = 'account-reader' as AccountId;
const other = 'account-other' as AccountId;

function setup() {
  const db = openDatabase(':memory:', librarySteps);
  const notice = createSharingNotice(db);
  const ask = (account: AccountId, method = 'GET') => {
    const response = handleSharingNoticeRequest(new Request('http://atomes.test/api/sharing-notice', { method }), { account, notice });
    return response.json().then((body) => ({ status: response.status, body: body as unknown }));
  };
  // What the migration of ATO-186 leaves for a reader who had Shared categories.
  const flag = (account: AccountId) => db.prepare("insert into account_setting (account, name) values (?, 'sharing-ended-notice')").run(account);
  return { ask, flag };
}

describe('/api/sharing-notice', () => {
  test('a reader the migration did not flag has no notice', async () => {
    const { ask } = setup();

    expect(await ask(reader)).toEqual({ status: 200, body: { pending: false } });
  });

  test('a flagged reader sees the notice until they dismiss it, and no other reader does', async () => {
    const { ask, flag } = setup();
    flag(reader);

    expect((await ask(reader)).body).toEqual({ pending: true });
    expect((await ask(other)).body).toEqual({ pending: false });

    expect(await ask(reader, 'DELETE')).toEqual({ status: 200, body: { pending: false } });
    expect((await ask(reader)).body).toEqual({ pending: false });
  });

  test('another method is refused', async () => {
    const { ask } = setup();

    expect((await ask(reader, 'PUT')).status).toBe(405);
  });
});
