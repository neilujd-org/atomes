// The admin panel on the server (ADR 0020): the gate, and the admin API.
// The panel is the one area checked on the server (ADR 0013, amendment): each
// admin page and each admin API route reads the browser session and the role
// of its Account from the tables, on every request, so a revoke works at once.
// Anyone else gets the same 404 as an unknown path, with no redirect: the
// panel does not show that it exists. Every answer to an Admin is `no-store`. The
// middleware refuses a write from another site (security.ts).
//   GET  /api/admin/accounts      { totals, accounts: AccountRow[] }; ?flagged=1: flagged Accounts only
//   POST /api/admin/accounts      { email, language } -> 201 { reference, mailSent } | 400 BadAddress | 400 BadLanguage
//                                 | 409 Exists (logged) | 429 TooMany (20 tries in one hour).
//                                 One mail to the person; no Invite.
//   POST /api/admin/accounts/delete { account, reference } -> 200 { sharedLeft } | 400 WrongReference
//                                 | 403 OwnAccount | 403 IsAdmin | 409 NoAccount. The full delete of
//                                 "Delete my account"; `reference` is the Account Reference the Admin typed.
//   GET  /api/admin/invites       { invites: InviteRow[] }
//   POST /api/admin/invites       { count, label? } -> 201 { invites: { id, tag, link }[], expiresAt } | 400 BadCount | 400 BadLabel
//                                 The links are in this answer only: never stored, never logged.
//   POST /api/admin/invites/revoke { id } -> 200 | 409 NotOpen
//   POST /api/admin/identity/show { account, reason } -> 200 { email?, atproto? } | 400 BadReason | 409 NoAccount
//   POST /api/admin/identity/find { email, reason } -> 200 { reference | null } | 400 BadReason | 400 BadAddress
//                                 The two answers that name a reader, each after a reason of 3 to 200
//                                 characters, each written to the Admin Log first. The typed address is never stored.
//   GET  /api/admin/admins        { admins: AdminRow[] }
//   POST /api/admin/roles/grant   { email } | { reference } -> 200 | 400 BadAddress | 422 NoAccount
//   POST /api/admin/roles/revoke  { account } -> 200 | 403 OwnRole | 409 NotAdmin
//   GET  /api/admin/log           { lines: LogRow[] }
//   GET  /api/admin/reports       { unconfirmed, reports: ReportRow[] }: Release Reports (ADR 0023),
//                                 Unconfirmed first; `unconfirmed` is their count (the Admin link in Settings).
//   POST /api/admin/reports/approve { id } -> 200 | 409 NotUnconfirmed. It counts for every follower from now on.
//   POST /api/admin/reports/delete  { id } -> 200 | 409 NoReport
//   GET  /api/admin/watch         WatchView: the last run of the nightly watch, and `late` after 48 h with no successful run.
//   GET  /api/admin/requests      { requests: AccessRequest[] }: the pending Access Requests (ADR 0025), oldest first,
//                                 with their address; their count is on the Admin link in Settings.
//   POST /api/admin/requests/approve { id } -> 201 { reference, mailSent } | 409 NoRequest | 409 Exists (request removed, logged)
//                                 | 409 NoContact | 429 TooMany. Adds the Account as POST /api/admin/accounts does,
//                                 with the mail in the language of the request.
//   POST /api/admin/requests/decline { id } -> 200 | 409 NoRequest. No mail.
//                                 The three answer 404 on an instance with ACCESS_REQUESTS off.
//   GET  /api/admin/corrections   { link: { username } | null, corrections: CorrectionRow[] }: the Series Corrections
//                                 (ATO-202), newest first, never with their author. Asks Inventaire nothing.
//   POST /api/admin/inventaire/link { username, password } -> 200 { username } | 400 BadLogin | 422 WrongLogin
//                                 | 429 TooMany (5 tries in 15 minutes) | 503 Unavailable. The password goes to
//                                 Inventaire once; only the session cookie stays, sealed, for this Admin only.
//   POST /api/admin/inventaire/unlink -> 200. Deletes our copy of the session.
//   POST /api/admin/corrections/preview { isbn } -> 200 { plan, token } | 409 NoCorrection | 503 Unavailable
//   POST /api/admin/corrections/send { isbn, token, series? } -> 200 { sent } | 200 { failed } | 409 NoLink
//                                 | 409 NoCorrection | 409 Changed | 409 NotSendable | 409 NeedsSeries | 503 Unavailable.
//                                 Makes the preview again; `series`: 'create' or a candidate URI of the preview.
//   POST /api/admin/corrections/done { isbn, token } -> 200 | 409 …: a Wikidata change made by hand.
//   POST /api/admin/corrections/dismiss { isbn } -> 200 | 409 NoCorrection
// An answer names a reader by Account Reference only; an Admin by identity.
import { createHash } from 'node:crypto';
import type { Catalog } from '../catalog/catalog';
import { previewOf, sendCorrection } from './admin-corrections';
import { inventaireLogin, type InventaireFetch } from './inventaire';
import type { InventaireLinks } from './inventaire-link';
import type { ReviewedReport } from '../catalog/release-reports';
import type { LoggedRun, WatchLog } from '../catalog/watch';
import { languages, type Language } from '../i18n/i18n';
import type { AccessRequests } from './access-requests';
import { forgetAccount, type DeleteDeps } from './account-data';
import { errorLogText, type AccountId, type Accounts } from './accounts';
import { accountRows, totalsOf, type AccountRow, type Totals } from './admin-accounts';
import type { AdminAction } from './admin-log';
import type { AdminStore, InviteFacts } from './admin-store';
import { readerOf } from './auth';
import type { AuthStore } from './auth-store';
import { can, type Permission, type Roles } from './roles';
import { accountAddedMail, type SendMail } from './mail';
import { normalEmail, type SignInCodes } from './sign-in-codes';

export interface AdminGateDeps {
  store: AuthStore;
  roles: Pick<Roles, 'rolesOf'>;
}

export interface AdminDeps extends AdminGateDeps {
  roles: Roles;
  accounts: Pick<Accounts, 'identitiesOf'>;
  admin: AdminStore;
  catalog: Pick<Catalog, 'correctionCounts' | 'reports' | 'sends' | 'stored'>;
  // Inventaire (ATO-202): the fixed host, and the link of each Admin to their own account there.
  inventaire: { fetch: InventaireFetch; links: InventaireLinks };
  // The origin of the instance, for an Invite link (settings.ts), never of the request.
  site: string;
  sendMail: SendMail;
  // The limit store that sign-in uses (auth.sqlite).
  limits: Pick<SignInCodes, 'allow'>;
  // The operator's contact of the instance settings (LEGAL_CONTACT), named in the mail of an added Account.
  // With none, no Account is added: the mail must say who to write to for the delete.
  contact?: string;
  // The stores of the delete of an Account, as "Delete my account" has them.
  deletion: DeleteDeps;
  // The run log of the nightly watch (ADR 0023), in catalog.sqlite.
  watch: Pick<WatchLog, 'last' | 'lastSuccess'>;
  // The Access Requests (ADR 0025); undefined when the instance takes none (ACCESS_REQUESTS off).
  requests?: Pick<AccessRequests, 'pending' | 'approve' | 'decline'>;
}

export const noStore = { 'cache-control': 'no-store' };

// The answer to anyone but an Admin, and for an unknown admin path: a bare
// 404, with no body and no header of its own, so Astro answers the 404 of the
// app, as it does for a path that does not exist.
export const notFound = () => new Response(null, { status: 404 });
const answer = (body: unknown, status = 200) => Response.json(body, { status, headers: noStore });
const refused = (status: number, error: string) => answer({ error }, status);

// The Admin of this request, or undefined: no session, or an Account with no
// right to open the panel.
export function adminOf(request: Request, { store, roles }: AdminGateDeps): { account: AccountId } | undefined {
  const reader = readerOf(request, { store });
  if (!reader || !can(roles.rolesOf(reader.account), 'panel.open')) return undefined;
  return { account: reader.account };
}

export interface AdminRow {
  account: string;
  // Email address, else handle, else DID.
  name: string;
  grantedAt: number;
  // The Admin who granted it, named as in the log; null for the script.
  grantedBy: string | null;
  you: boolean;
}

export interface LogRow {
  at: number;
  // The name of the Admin (their Account Reference once they are no Admin); null for the script.
  admin: string | null;
  action: AdminAction;
  // The Account it touched: its Account Reference, or its name when it is an Admin now; null for an Invite or a search with no match.
  target: string | null;
  detail: string | null;
}

// How the panel names an Account: an Admin of now by identity (email address,
// else handle, else DID), since an Admin is not pseudonymous to the other
// Admins; any other Account, a former Admin and a deleted Account too, by its
// Account Reference. One lookup for each Account.
function namer(deps: AdminDeps): (account: string) => string {
  const references = deps.admin.references();
  const admins = new Set(deps.roles.admins().map(({ account }) => account));
  const names = new Map<string, string>();
  return (account) => {
    let name = names.get(account);
    if (name === undefined) {
      const { email, did } = admins.has(account) ? deps.accounts.identitiesOf(account as AccountId) : {};
      name = email ?? (did && (deps.store.handleOf(account as AccountId) ?? did)) ?? references.get(account) ?? account;
      names.set(account, name);
    }
    return name;
  };
}

// The totals of the instance and one row for each Account, from grouped
// queries on the three SQLite files. Nothing in it names a reader.
// A row as the Admin `you` sees it. The panel deletes neither their own Account (Settings does that) nor an Admin (revoke the role first).
export type AccountsRow = AccountRow & { you: boolean; admin: boolean };

export function accountsView(
  deps: AdminDeps,
  { you, flagged = false, now = Date.now() }: { you: string; flagged?: boolean; now?: number },
): { totals: Totals; accounts: AccountsRow[] } {
  const sessions = deps.store.sessionCounts();
  const corrections = deps.catalog.correctionCounts(new Date(now - 7 * 24 * 3600 * 1000));
  const facts = deps.admin.accountFacts(now).map((each) => ({
    ...each,
    sessions: sessions.get(each.account) ?? 0,
    corrections: corrections.get(each.account)?.total ?? 0,
    corrections7d: corrections.get(each.account)?.recent ?? 0,
  }));
  const admins = new Set(deps.roles.admins().map(({ account }) => account));
  const rows = accountRows(facts, deps.admin.references(), now).map((row) => ({ ...row, you: row.account === you, admin: admins.has(row.account) }));
  return { totals: totalsOf(facts, deps.admin.inviteTotals(now), now), accounts: flagged ? rows.filter(({ flags }) => flags.length > 0) : rows };
}

// Accounts an Admin adds in one hour, by hand or from Access Requests: an error or a stolen session cannot send mail to many addresses.
export const addLimit = { max: 20, windowMs: 3600 * 1000 } as const;

// Each try counts, so the form cannot test many addresses. The key holds a hash: no Account ID stays in auth.sqlite after a delete.
const mayAdd = (deps: AdminDeps, admin: AccountId) =>
  deps.limits.allow(`admin-add:${createHash('sha256').update(admin).digest('hex')}`, addLimit.max, addLimit.windowMs);

// The mail to a person whose Account an Admin added. The Account stays when the mail fails; the panel says so.
// No address reaches a log line.
function sendAddedMail(deps: AdminDeps, address: string, language: Language, contact: string): Promise<boolean> {
  return deps.sendMail(accountAddedMail(address, language, deps.site, contact)).then(
    () => true,
    (error: unknown) => {
      console.warn(`Added-Account mail failed: ${errorLogText(error).replaceAll(address, '[address]')}`);
      return false;
    },
  );
}

export const reasonLimits = { min: 3, max: 200 } as const;

// The Admin Log keeps no email address: a reason or a label that holds one is refused.
const holdsAddress = (text: string) => /[^\s@]+@[^\s@]+\.[^\s@]+/.test(text);

// The reason an Admin typed, or the refusal.
function reasonOf(value: unknown): { reason: string } | { refusal: Response } {
  const reason = typeof value === 'string' ? value.trim() : '';
  if (reason.length < reasonLimits.min || reason.length > reasonLimits.max) return { refusal: refused(400, 'BadReason') };
  if (holdsAddress(reason)) return { refusal: refused(400, 'ReasonHasAddress') };
  return { reason };
}

export const inviteLimits = { maxCount: 50, maxLabel: 60 } as const;

// The short name of an Invite: the start of its token hash. The made link and its row in the list show it, so the Admin knows which row is which link.
export const inviteTag = (id: string) => id.slice(0, 6).toUpperCase();

// An Invite in the list: its maker and the Account that used it show as Account References.
export type InviteRow = Omit<InviteFacts, 'madeBy' | 'usedBy'> & { tag: string; madeBy: string | null; usedBy: string | null; canRevoke: boolean };

export function inviteRows(deps: AdminDeps, now = Date.now()): InviteRow[] {
  const references = deps.admin.references();
  const reference = (account: string | null) => (account === null ? null : (references.get(account) ?? null));
  return deps.admin.invites(now).map((invite) => ({
    ...invite,
    tag: inviteTag(invite.id),
    madeBy: reference(invite.madeBy),
    usedBy: reference(invite.usedBy),
    canRevoke: invite.state === 'open' && invite.origin !== 'reader',
  }));
}

export function adminRows(deps: AdminDeps, you: AccountId): AdminRow[] {
  const nameOf = namer(deps);
  return deps.roles.admins().map(({ account, grantedAt, grantedBy }) => ({
    account,
    name: nameOf(account),
    grantedAt,
    grantedBy: grantedBy === null ? null : nameOf(grantedBy),
    you: account === you,
  }));
}

export function logRows(deps: AdminDeps): LogRow[] {
  const nameOf = namer(deps);
  return deps.admin.log().map(({ at, admin, action, target, detail }) => ({
    at,
    admin: admin === null ? null : nameOf(admin),
    action,
    target: target === null || action.startsWith('invite.') ? null : nameOf(target),
    detail,
  }));
}

// The watch runs once a night: after this long with no successful run, the panel warns.
export const watchLateMs = 48 * 3600 * 1000;

export interface WatchView {
  last?: LoggedRun;
  // No nightly run ended with success in the last 48 h, or none ever did.
  late: boolean;
}

export function watchView(watch: AdminDeps['watch'], now = Date.now()): WatchView {
  const success = watch.lastSuccess();
  const last = watch.last();
  return { ...(last && { last }), late: success === undefined || now - Date.parse(success) > watchLateMs };
}

// A Release Report in the panel: its reporter as an Account Reference, never the Account ID.
export type ReportRow = Omit<ReviewedReport, 'account'> & { reporter: string | null };

export function reportRows(deps: AdminDeps): ReportRow[] {
  const references = deps.admin.references();
  return deps.catalog.reports.review().map(({ account, ...report }) => ({ ...report, reporter: references.get(account) ?? null }));
}

// The Admin Log line of a Release Report: the Volume it is about. The report itself may be gone.
const reportDetail = ({ series, volume, isbn }: ReviewedReport) => [series ?? '?', String(volume), ...(isbn ? [isbn] : [])].join(' · ');

async function bodyOf(request: Request): Promise<Record<string, unknown>> {
  const body: unknown = await request.json().catch(() => undefined);
  return typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
}

type Route = (request: Request, deps: AdminDeps, admin: AccountId) => Response | Promise<Response>;

const linkLimit = { max: 5, windowMs: 15 * 60_000 };
const isbnOf = (value: unknown) => (typeof value === 'string' && /^97[89]\d{10}$/.test(value) ? value : undefined);
const correctionsOf = (deps: AdminDeps) => ({ catalog: deps.catalog, inventaire: deps.inventaire.fetch });

// A Series Correction the Admin acts on: it must be listed, with its Correction.
const hasCorrection = (deps: AdminDeps, isbn: string | undefined) =>
  isbn !== undefined && deps.catalog.sends.list().some((row) => row.isbn === isbn && row.state !== 'removed');

const correctionRoutes: Record<string, { permission: Permission; run: Route }> = {
  'GET /api/admin/corrections': {
    permission: 'corrections.read',
    run: (_, deps, admin) => {
      const link = deps.inventaire.links.get(admin);
      return answer({ link: link ? { username: link.username } : null, corrections: deps.catalog.sends.list() });
    },
  },
  'POST /api/admin/inventaire/link': {
    permission: 'corrections.send',
    async run(request, deps, admin) {
      const { username, password } = await bodyOf(request);
      if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password || username.length > 200 || password.length > 500)
        return refused(400, 'BadLogin');
      if (!deps.limits.allow(`inventaire-link:${createHash('sha256').update(admin).digest('hex')}`, linkLimit.max, linkLimit.windowMs)) return refused(429, 'TooMany');
      const login = await inventaireLogin(deps.inventaire.fetch, username.trim(), password);
      if ('refused' in login) return refused(422, 'WrongLogin');
      if ('unavailable' in login) return refused(503, 'Unavailable');
      // The role is checked again in the same statement: it can be revoked during the sign-in.
      if (!deps.inventaire.links.set(admin, login.session)) return notFound();
      deps.admin.write({ admin, action: 'inventaire.link', target: null, detail: null });
      return answer({ username: login.session.username });
    },
  },
  'POST /api/admin/inventaire/unlink': {
    permission: 'corrections.send',
    run(_, deps, admin) {
      if (deps.inventaire.links.remove(admin)) deps.admin.write({ admin, action: 'inventaire.unlink', target: null, detail: null });
      return answer({});
    },
  },
  'POST /api/admin/corrections/preview': {
    permission: 'corrections.send',
    async run(request, deps) {
      const isbn = isbnOf((await bodyOf(request)).isbn);
      if (!isbn || !hasCorrection(deps, isbn)) return refused(409, 'NoCorrection');
      const preview = await previewOf(isbn, correctionsOf(deps));
      if ('noCorrection' in preview) return refused(409, 'NoCorrection');
      if ('unavailable' in preview) return refused(503, 'Unavailable');
      return answer({ plan: preview.plan, token: preview.token });
    },
  },
  'POST /api/admin/corrections/send': {
    permission: 'corrections.send',
    async run(request, deps, admin) {
      const { isbn: typed, token, series } = await bodyOf(request);
      const isbn = isbnOf(typed);
      if (!isbn || !hasCorrection(deps, isbn)) return refused(409, 'NoCorrection');
      const session = deps.inventaire.links.get(admin);
      if (!session) return refused(409, 'NoLink');
      const outcome = await sendCorrection(isbn, token, series, session, correctionsOf(deps));
      if ('refusal' in outcome) return refused(outcome.refusal === 'Unavailable' ? 503 : 409, outcome.refusal);
      if ('failed' in outcome) {
        // Inventaire ended the session: the section asks for the link again.
        if (outcome.failed.reason === 'session-ended') deps.inventaire.links.remove(admin);
        const { reason, created } = outcome.failed;
        deps.admin.write({ admin, action: 'correction.send-failed', target: null, detail: [isbn, reason, created].filter(Boolean).join(' ') });
        return answer(outcome);
      }
      const { uri, created } = outcome.sent;
      deps.admin.write({ admin, action: 'correction.send', target: null, detail: [isbn, uri, created].filter(Boolean).join(' ') });
      return answer(outcome);
    },
  },
  'POST /api/admin/corrections/done': {
    permission: 'corrections.send',
    async run(request, deps, admin) {
      const { isbn: typed, token } = await bodyOf(request);
      const isbn = isbnOf(typed);
      if (!isbn || !hasCorrection(deps, isbn)) return refused(409, 'NoCorrection');
      const preview = await previewOf(isbn, correctionsOf(deps));
      if ('unavailable' in preview) return refused(503, 'Unavailable');
      if ('noCorrection' in preview) return refused(409, 'NoCorrection');
      if (preview.token !== token) return refused(409, 'Changed');
      if (preview.plan.kind !== 'wikidata') return refused(409, 'NotWikidata');
      deps.catalog.sends.record(isbn, { state: 'done', uri: preview.plan.work }, preview.at.spot);
      deps.admin.write({ admin, action: 'correction.done', target: null, detail: `${isbn} ${preview.plan.work}` });
      return answer({});
    },
  },
  'POST /api/admin/corrections/dismiss': {
    permission: 'corrections.send',
    async run(request, deps, admin) {
      const isbn = isbnOf((await bodyOf(request)).isbn);
      if (!isbn || !hasCorrection(deps, isbn)) return refused(409, 'NoCorrection');
      deps.catalog.sends.record(isbn, { state: 'dismissed' });
      deps.admin.write({ admin, action: 'correction.dismiss', target: null, detail: isbn });
      return answer({});
    },
  },
};

const routes: Record<string, { permission: Permission; run: Route }> = {
  ...correctionRoutes,
  'GET /api/admin/accounts': {
    permission: 'accounts.read',
    run: (request, deps, admin) => answer(accountsView(deps, { you: admin, flagged: new URL(request.url).searchParams.get('flagged') === '1' })),
  },
  'POST /api/admin/accounts': {
    permission: 'accounts.add',
    async run(request, deps, admin) {
      const { contact } = deps;
      if (!contact) return refused(409, 'NoContact');
      const { email, language } = await bodyOf(request);
      const address = normalEmail(email);
      if (!address) return refused(400, 'BadAddress');
      if (!languages.includes(language as Language)) return refused(400, 'BadLanguage');
      if (!mayAdd(deps, admin)) return refused(429, 'TooMany');
      const account = deps.admin.addAccount(admin, address);
      if (account === undefined) {
        // The Admin learned that this address has an Account: a trace, with no address.
        deps.admin.write({ admin, action: 'account.add-exists', target: deps.roles.accountOf(address) ?? null, detail: null });
        return refused(409, 'Exists');
      }
      const mailSent = await sendAddedMail(deps, address, language as Language, contact);
      return answer({ reference: deps.admin.references().get(account), mailSent }, 201);
    },
  },
  'POST /api/admin/accounts/delete': {
    permission: 'accounts.delete',
    async run(request, deps, admin) {
      const { account, reference } = await bodyOf(request);
      if (typeof account !== 'string' || !deps.admin.hasAccount(account)) return refused(409, 'NoAccount');
      if (account === admin) return refused(403, 'OwnAccount');
      if (can(deps.roles.rolesOf(account), 'panel.open')) return refused(403, 'IsAdmin');
      // The Admin typed the Account Reference of this Account, and of no other.
      if (typeof reference !== 'string' || reference.trim().toUpperCase() !== deps.admin.references().get(account)) return refused(400, 'WrongReference');
      // The log line first: no delete runs with no trace, even one that fails on its way.
      deps.admin.write({ admin, action: 'account.delete', target: account, detail: null });
      const { sharedLeft } = await forgetAccount(account as AccountId, deps.deletion);
      return answer({ sharedLeft });
    },
  },
  'GET /api/admin/invites': { permission: 'invites.make', run: (_, deps) => answer({ invites: inviteRows(deps) }) },
  'POST /api/admin/invites': {
    permission: 'invites.make',
    async run(request, deps, admin) {
      const { count, label } = await bodyOf(request);
      if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > inviteLimits.maxCount) return refused(400, 'BadCount');
      if (label !== undefined && label !== null && typeof label !== 'string') return refused(400, 'BadLabel');
      const text = (label ?? '').trim();
      if (text.length > inviteLimits.maxLabel || holdsAddress(text)) return refused(400, 'BadLabel');
      const { made, expiresAt } = deps.admin.makeInvites(admin, count, text || null);
      const invites = made.map(({ token, id }) => ({ id, tag: inviteTag(id), link: `${deps.site}/sign-in#invite=${token}` }));
      return answer({ invites, expiresAt }, 201);
    },
  },
  'POST /api/admin/invites/revoke': {
    permission: 'invites.revoke',
    async run(request, deps, admin) {
      const { id } = await bodyOf(request);
      if (typeof id !== 'string' || !deps.admin.revokeInvite(admin, id)) return refused(409, 'NotOpen');
      return answer({});
    },
  },
  'POST /api/admin/identity/show': {
    permission: 'identity.show',
    async run(request, deps, admin) {
      const { account, reason: typed } = await bodyOf(request);
      const checked = reasonOf(typed);
      if ('refusal' in checked) return checked.refusal;
      if (typeof account !== 'string' || !deps.admin.hasAccount(account)) return refused(409, 'NoAccount');
      // The log line first: no identity leaves with no trace.
      deps.admin.write({ admin, action: 'identity.show', target: account, detail: checked.reason });
      const { email, did } = deps.accounts.identitiesOf(account as AccountId);
      return answer({ email, atproto: did && (deps.store.handleOf(account as AccountId) ?? did) });
    },
  },
  'POST /api/admin/identity/find': {
    permission: 'identity.show',
    async run(request, deps, admin) {
      const { email, reason: typed } = await bodyOf(request);
      const checked = reasonOf(typed);
      if ('refusal' in checked) return checked.refusal;
      const address = normalEmail(email);
      if (!address) return refused(400, 'BadAddress');
      const account = deps.roles.accountOf(address);
      // With no match: no target. The typed address is never stored.
      deps.admin.write({ admin, action: 'identity.find', target: account ?? null, detail: checked.reason });
      return answer({ reference: account === undefined ? null : (deps.admin.references().get(account) ?? null) });
    },
  },
  'GET /api/admin/admins': { permission: 'panel.open', run: (_, deps, admin) => answer({ admins: adminRows(deps, admin) }) },
  'GET /api/admin/log': { permission: 'log.read', run: (_, deps) => answer({ lines: logRows(deps) }) },
  'GET /api/admin/reports': {
    permission: 'reports.read',
    run: (_, deps) => answer({ unconfirmed: deps.catalog.reports.unconfirmedCount(), reports: reportRows(deps) }),
  },
  'GET /api/admin/watch': { permission: 'watch.read', run: (_, deps) => answer(watchView(deps.watch)) },
  'GET /api/admin/requests': {
    permission: 'requests.read',
    run: (_, { requests }) => (requests ? answer({ requests: requests.pending() }) : notFound()),
  },
  'POST /api/admin/requests/approve': {
    permission: 'requests.answer',
    async run(request, deps, admin) {
      const { requests, contact } = deps;
      if (!requests) return notFound();
      if (!contact) return refused(409, 'NoContact');
      const { id } = await bodyOf(request);
      if (!mayAdd(deps, admin)) return refused(429, 'TooMany');
      const approval = typeof id === 'string' ? requests.approve(admin, id) : undefined;
      if (!approval) return refused(409, 'NoRequest');
      if ('exists' in approval) return refused(409, 'Exists');
      const mailSent = await sendAddedMail(deps, approval.email, approval.language, contact);
      return answer({ reference: deps.admin.references().get(approval.account), mailSent }, 201);
    },
  },
  'POST /api/admin/requests/decline': {
    permission: 'requests.answer',
    async run(request, { requests }, admin) {
      if (!requests) return notFound();
      const { id } = await bodyOf(request);
      if (typeof id !== 'string' || !requests.decline(admin, id)) return refused(409, 'NoRequest');
      return answer({});
    },
  },
  // The Release Reports live in catalog.sqlite and the Admin Log in library.sqlite: no shared
  // transaction. The log line comes after the change, so it only names what happened.
  'POST /api/admin/reports/approve': {
    permission: 'reports.approve',
    async run(request, deps, admin) {
      const { id } = await bodyOf(request);
      const report = typeof id === 'number' ? deps.catalog.reports.approve(id) : undefined;
      if (!report) return refused(409, 'NotUnconfirmed');
      deps.admin.write({ admin, action: 'report.approve', target: report.account, detail: reportDetail(report) });
      return answer({});
    },
  },
  'POST /api/admin/reports/delete': {
    permission: 'reports.delete',
    async run(request, deps, admin) {
      const { id } = await bodyOf(request);
      const report = typeof id === 'number' ? deps.catalog.reports.remove(id) : undefined;
      if (!report) return refused(409, 'NoReport');
      deps.admin.write({ admin, action: 'report.delete', target: report.account, detail: reportDetail(report) });
      return answer({});
    },
  },
  'POST /api/admin/roles/grant': {
    permission: 'roles.grant',
    async run(request, deps, admin) {
      const { email, reference } = await bodyOf(request);
      // By Account Reference: the Accounts part shows it, so an Account with no email address can get the role too.
      if (typeof reference === 'string') {
        const typed = reference.trim().toUpperCase();
        const account = [...deps.admin.references()].find(([id, each]) => each === typed && deps.admin.hasAccount(id))?.[0];
        if (account === undefined) return refused(422, 'NoAccount');
        deps.roles.grant(account, admin);
        return answer({});
      }
      const address = normalEmail(email);
      if (!address) return refused(400, 'BadAddress');
      const account = deps.roles.accountOf(address);
      if (account === undefined) {
        // The Admin learned that no Account has this address: a trace with no target, and never the address.
        deps.admin.write({ admin, action: 'role.grant-no-account', target: null, detail: null });
        return refused(422, 'NoAccount');
      }
      deps.roles.grant(account, admin);
      return answer({});
    },
  },
  'POST /api/admin/roles/revoke': {
    permission: 'roles.revoke',
    async run(request, deps, admin) {
      const { account } = await bodyOf(request);
      if (account === admin) return refused(403, 'OwnRole');
      if (typeof account !== 'string' || !deps.roles.revoke(account, admin)) return refused(409, 'NotAdmin');
      return answer({});
    },
  },
};

// Every route under /api/admin/ (src/pages/api/admin/[...path].ts).
export async function handleAdminRequest(request: Request, deps: AdminDeps): Promise<Response> {
  const admin = adminOf(request, deps);
  if (!admin) return notFound();
  const route = routes[`${request.method} ${new URL(request.url).pathname}`];
  if (!route || !can(deps.roles.rolesOf(admin.account), route.permission)) return notFound();
  return route.run(request, deps, admin.account);
}
