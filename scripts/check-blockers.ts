// Tells an agent, when its session starts, to check the blockers of the Orbit
// task of this branch before any work (CLAUDE.md, "Issue tracker").
// The SessionStart hook in .claude/settings.json runs it; what it prints goes
// into the agent's context. It does not ask Orbit: the agent checks through
// the Orbit MCP, so the hook needs no key and no network.
import { execFileSync } from 'node:child_process';

// The task key in a branch name: Jean names branches like `ato-208-blocker-hook-orbit`.
export function ticketOf(branch: string): string | undefined {
  const number = /(?:^|[/-])ato-(\d+)(?:-|$)/i.exec(branch)?.[1];
  return number === undefined ? undefined : `ATO-${number}`;
}

export function blockerCheck(ticket: string): string {
  return [
    `${ticket} is the Orbit task of this branch. Before any work on it, check its blockers.`,
    'Load the Orbit tools by name (ToolSearch `select:mcp__orbit__get_task,mcp__orbit__list_comments,mcp__orbit__list_task_relations`),',
    `then fetch ${ticket}, its comments and its relations (\`list_task_relations\`):`,
    'a `blocks` relation with `direction: "incoming"` is a blocker. Fetch each blocker.',
    `If a blocker is not Done, Cancelled or Duplicate, do not start work on ${ticket}: tell the user, and ask whether to work on the blocker first.`,
    'A sub-session (started by another session with `send_chat_message`) has no Orbit tools: use the blockers in its orchestrator brief.',
    'Any other session with no Orbit tools: stop, and tell the user to check `/mcp`.',
  ].join(' ');
}

if (process.argv[1]?.endsWith('check-blockers.ts')) {
  const ticket = ticketOf(execFileSync('git', ['branch', '--show-current'], { encoding: 'utf8' }).trim());
  if (ticket) console.log(blockerCheck(ticket));
}
