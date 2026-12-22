import { describe, expect, test } from 'vitest';
import { blockerCheck, ticketOf } from './check-blockers';

describe('the ticket of a branch', () => {
  test.each([
    ['ato-208-blocker-hook-orbit', 'ATO-208'],
    ['feature/ato-12-series-page', 'ATO-12'],
    ['ATO-12', 'ATO-12'],
    ['linear-core-33-to-buy-list', undefined],
    ['tomato-12-salad', undefined],
    ['blocker-check', undefined],
    ['main', undefined],
    ['docs/coolify-host-builds', undefined],
  ])('%s → %s', (branch, ticket) => {
    expect(ticketOf(branch)).toBe(ticket);
  });
});

describe('the message to the agent', () => {
  const message = blockerCheck('ATO-12');

  test('names the ticket and the Orbit tools to load', () => {
    expect(message).toMatch(/^ATO-12 is the Orbit task of this branch\./);
    expect(message).toContain('select:mcp__orbit__get_task,mcp__orbit__list_comments,mcp__orbit__list_task_relations');
  });

  test('gives the blocker rule of CLAUDE.md', () => {
    expect(message).toContain('a `blocks` relation with `direction: "incoming"` is a blocker');
    expect(message).toContain('If a blocker is not Done, Cancelled or Duplicate, do not start work on ATO-12');
  });

  test('says what to do with no Orbit tools', () => {
    expect(message).toContain('orchestrator brief');
    expect(message).toContain('`/mcp`');
  });
});
