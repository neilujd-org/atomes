// The run-time settings of an Atomes instance (ADR 0007, ADR 0013). The image
// holds no secret: each instance gives these as environment variables.
// No import outside `node:` and relative `.ts` files that follow the same
// rule: `scripts/check-settings.ts` runs this file with Node alone, before
// the server starts, so a missing setting stops the start.
import { isVapidPair, type VapidKeys } from './web-push.ts';

export interface Settings {
  // Folder for the SQLite files (the Docker volume, ADR 0007).
  dataDir: string;
  // The https origin readers open: PUBLIC_APP_ORIGIN, or the Coolify URL on a
  // pull request preview. Not set in local development: then the
  // server is a loopback public client on http://127.0.0.1 (spike 0003).
  appOrigin?: string;
  // Port of the loopback redirect URI in local development.
  port: number;
  // Who may make an Account (ADR 0016): SIGN_UP, `invite` when not set. Only
  // `invite` runs today: a new Account needs an Invite (invites.ts).
  signUp: 'invite';
  // 32 bytes. Encrypts OAuth tokens and DPoP keys at rest.
  sessionKey: Buffer;
  // The confidential client's private key, an ES256 JWK with a `kid`, as JSON.
  // Required with `appOrigin`.
  oauthPrivateKey?: string;
  // The SMTP server that sends Sign-in Codes (ADR 0016), as an smtp:// or
  // smtps:// URL with its user and password, and the From of the mails.
  // Required in a built server; the dev server keeps its mails in the dev
  // outbox (mail.ts) and sends none.
  smtpUrl?: string;
  mailFrom?: string;
  // PREVIEW_ACCOUNT_EMAIL, trimmed and lower-cased: on a pull request preview
  // only, the server makes an Account with this address at start, so the
  // owner signs in with a Sign-in Code and no Invite. A preview gets the
  // staging variables: staging and production ignore it.
  previewAccountEmail?: string;
  // LANDING_PAGE (M12): `on` shows the Landing page at /welcome to a visitor
  // who opens Home with no session; `off` (default) answers 404 there, and Home
  // leads to sign-in.
  landingPage: boolean;
  // ACCESS_REQUESTS (ADR 0025): `on` opens /request-access, where a person with
  // no Account sends an Access Request that an Admin answers in the admin panel;
  // `off` (default) answers 404 there and shows no link to it.
  accessRequests: boolean;
  // SPACES (ADR 0024): `on` lets a reader whose PDS has Spaces keep their
  // Library in their own Space too, from Settings "Your data"; `off` (default)
  // shows nothing about Spaces and makes no Space call.
  spaces: boolean;
}

// No parameter property (`readonly problems` in the constructor): Node's type
// stripping cannot run it.
export class SettingsError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`Atomes cannot start. Fix these settings:\n${problems.map((problem) => `- ${problem}`).join('\n')}`);
    this.name = 'SettingsError';
    this.problems = problems;
  }
}

// Every problem at once, so one restart is enough. Never puts a secret value in a message.
// `sendsMail: false`: for a script that sends no mail (scripts/invite.ts), the
// mail settings are not asked.
export function readSettings(env: Record<string, string | undefined>, { sendsMail = true } = {}): Settings {
  const problems: string[] = [];

  const originName = previewUrl(env) ? 'COOLIFY_URL' : 'PUBLIC_APP_ORIGIN';
  const appOrigin = givenOrigin(env);
  const httpsOrigin = appOrigin !== undefined && isHttpsOrigin(appOrigin);
  if (appOrigin !== undefined && !httpsOrigin) {
    problems.push(`${originName} must be an https origin, for example https://atomes.example.org. Found: ${appOrigin}`);
  }

  const signUp = env.SIGN_UP?.trim() || 'invite';
  if (signUp === 'open') {
    problems.push('SIGN_UP=open: open sign-up is not built yet. Use SIGN_UP=invite, and make Invites with scripts/invite.ts.');
  } else if (signUp !== 'invite') {
    problems.push(`SIGN_UP must be invite or open. Found: ${signUp}`);
  }

  const sessionKey = Buffer.from(env.SESSION_ENCRYPTION_KEY?.trim() ?? '', 'base64');
  if (!env.SESSION_ENCRYPTION_KEY?.trim()) {
    problems.push('SESSION_ENCRYPTION_KEY is not set: give 32 random bytes in base64 (openssl rand -base64 32).');
  } else if (sessionKey.length !== 32) {
    problems.push('SESSION_ENCRYPTION_KEY must be 32 bytes in base64 (openssl rand -base64 32).');
  }

  const oauthPrivateKey = env.OAUTH_PRIVATE_KEY?.trim() || undefined;
  // Asked only once the origin is right: one problem at a time for that pair.
  if (httpsOrigin) {
    if (!oauthPrivateKey) {
      problems.push('OAUTH_PRIVATE_KEY is not set: an https instance needs its ES256 private key as a JWK (docs/staging-coolify.md).');
    } else if (!isPrivateEs256Jwk(oauthPrivateKey)) {
      problems.push('OAUTH_PRIVATE_KEY must be an ES256 private JWK with a "kid" (kty EC, crv P-256, d).');
    }
  }

  // Required out of the dev server: a built server (NODE_ENV=production in the
  // image) or `bun run phone`.
  const smtpUrl = env.SMTP_URL?.trim() || undefined;
  const mailFrom = env.MAIL_FROM?.trim() || undefined;
  if (sendsMail && env.NODE_ENV !== 'development') {
    if (!smtpUrl) {
      problems.push('SMTP_URL is not set: give the SMTP server that sends Sign-in Codes, for example smtps://user:password@smtp.example.org:465.');
    } else if (!/^smtps?:\/\/[^/]/.test(smtpUrl)) {
      problems.push('SMTP_URL must be an smtp:// or smtps:// URL, for example smtps://user:password@smtp.example.org:465.');
    }
    if (!mailFrom) {
      problems.push('MAIL_FROM is not set: give the sender of the mails, for example "Atomes <atomes@example.org>".');
    } else if (!/[^\s@<]+@[^\s@>]+/.test(mailFrom)) {
      problems.push(`MAIL_FROM must hold an email address, for example "Atomes <atomes@example.org>". Found: ${mailFrom}`);
    }
  }

  const appEnv = env.APP_ENV?.trim();
  if (appEnv && appEnv !== 'production' && appEnv !== 'staging') {
    problems.push(`APP_ENV must be production or staging. Found: ${appEnv}`);
  }

  const previewAccountEmail = isPreview(env) ? env.PREVIEW_ACCOUNT_EMAIL?.trim().toLowerCase() || undefined : undefined;
  // The rule of normalEmail (sign-in-codes.ts), which this file cannot import.
  // The message names no address: the deployment log keeps it.
  if (previewAccountEmail !== undefined && (previewAccountEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(previewAccountEmail))) {
    problems.push('PREVIEW_ACCOUNT_EMAIL must be one email address, for example owner@example.org.');
  }

  const landing = env.LANDING_PAGE?.trim() || 'off';
  if (landing !== 'on' && landing !== 'off') problems.push(`LANDING_PAGE must be on or off. Found: ${landing}`);

  const requests = env.ACCESS_REQUESTS?.trim() || 'off';
  if (requests !== 'on' && requests !== 'off') problems.push(`ACCESS_REQUESTS must be on or off. Found: ${requests}`);

  const spacesValue = env.SPACES?.trim() || 'off';
  if (spacesValue !== 'on' && spacesValue !== 'off') problems.push(`SPACES must be on or off. Found: ${spacesValue}`);

  // Development and E2E only (space-host.fake.ts): a built server ignores it, as CATALOG_SOURCES.
  const spaceHost = env.SPACE_HOST?.trim();
  if (env.NODE_ENV === 'development' && spaceHost && spaceHost !== 'fake') problems.push(`SPACE_HOST must be fake, or not set. Found: ${spaceHost}`);

  const scriptUrl = env.RYBBIT_SCRIPT_URL?.trim();
  const siteId = env.RYBBIT_SITE_ID?.trim();
  if (Boolean(scriptUrl) !== Boolean(siteId)) {
    problems.push('RYBBIT_SCRIPT_URL and RYBBIT_SITE_ID go together: set both, or neither.');
  }
  if (scriptUrl && !isRybbitScript(scriptUrl)) {
    problems.push(`RYBBIT_SCRIPT_URL must be the https URL of a Rybbit script.js, for example https://analytics.example.org/api/script.js. Found: ${scriptUrl}`);
  }
  if (siteId && !isSiteId(siteId)) {
    problems.push(`RYBBIT_SITE_ID must be the site ID Rybbit gives, letters and digits only. Found: ${siteId}`);
  }

  const pushPublic = env.PUSH_PUBLIC_KEY?.trim();
  const pushPrivate = env.PUSH_PRIVATE_KEY?.trim();
  if (Boolean(pushPublic) !== Boolean(pushPrivate)) {
    problems.push('PUSH_PUBLIC_KEY and PUSH_PRIVATE_KEY go together: set both, or neither (bun scripts/push-keys.ts makes them).');
  } else if (pushPublic && pushPrivate && !isVapidPair(pushPublic, pushPrivate)) {
    problems.push('PUSH_PUBLIC_KEY and PUSH_PRIVATE_KEY must be a pair that bun scripts/push-keys.ts made: two base64url P-256 keys, the public one of the private one.');
  }

  const port = Number(env.PORT ?? 4321);
  if (!Number.isInteger(port) || port <= 0) problems.push(`PORT must be a port number. Found: ${String(env.PORT)}`);

  if (problems.length > 0) throw new SettingsError(problems);
  return {
    dataDir: env.DATA_DIR?.trim() || 'data',
    appOrigin: appOrigin && new URL(appOrigin).origin,
    port,
    signUp: 'invite',
    sessionKey,
    oauthPrivateKey,
    smtpUrl,
    mailFrom,
    previewAccountEmail,
    landingPage: landingPage(env),
    accessRequests: accessRequests(env),
    spaces: spaces(env),
  };
}

// Whether this instance has the Landing page. Read by the pages from the
// environment, as appEnvironment: readSettings has refused a wrong value at start.
export function landingPage(env: Record<string, string | undefined>): boolean {
  return env.LANDING_PAGE?.trim() === 'on';
}

// Whether this instance takes Access Requests (ADR 0025), read as landingPage.
export function accessRequests(env: Record<string, string | undefined>): boolean {
  return env.ACCESS_REQUESTS?.trim() === 'on';
}

// Whether this instance offers Spaces (ADR 0024), read as landingPage.
export function spaces(env: Record<string, string | undefined>): boolean {
  return env.SPACES?.trim() === 'on';
}

// The Rybbit script that measures the audience of the pages (cookieless, self-hosted
// by the operator): RYBBIT_SCRIPT_URL, its https script.js, and RYBBIT_SITE_ID.
// Read by the pages from the environment, as appEnvironment: readSettings has
// refused a wrong value at start. Undefined when not set (local development, E2E,
// an instance that measures nothing).
export interface Rybbit {
  scriptUrl: string;
  siteId: string;
  // Where the script loads from and sends its events: the CSP allows it.
  origin: string;
}

export function rybbit(env: Record<string, string | undefined>): Rybbit | undefined {
  const scriptUrl = env.RYBBIT_SCRIPT_URL?.trim();
  const siteId = env.RYBBIT_SITE_ID?.trim();
  if (!scriptUrl || !siteId || !isRybbitScript(scriptUrl) || !isSiteId(siteId)) return undefined;
  return { scriptUrl, siteId, origin: new URL(scriptUrl).origin };
}

// The script finds its host in its own src, before `/script.js`.
function isRybbitScript(value: string): boolean {
  return isHttpsOrigin(value) && new URL(value).pathname.endsWith('/script.js');
}

function isSiteId(value: string): boolean {
  return /^[A-Za-z0-9]{1,64}$/.test(value);
}

// The VAPID keys of Web Push (ADR 0023): PUSH_PUBLIC_KEY and PUSH_PRIVATE_KEY,
// made by scripts/push-keys.ts. Read from the environment, as rybbit:
// readSettings has refused a wrong pair at start. Undefined when not set:
// push is off, its switches are hidden, and the rest works.
export function push(env: Record<string, string | undefined>): VapidKeys | undefined {
  const publicKey = env.PUSH_PUBLIC_KEY?.trim();
  const privateKey = env.PUSH_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey || !isVapidPair(publicKey, privateKey)) return undefined;
  return { publicKey, privateKey };
}

// The facts of the Legal notice (/legal) that change with each instance:
// LEGAL_PUBLISHER (who publishes it), LEGAL_CONTACT (how to reach them) and
// LEGAL_HOST (the host's company name, postal address and phone). Free text,
// shown as given; a missing one shows as not given on the page.
export interface LegalFacts {
  publisher?: string;
  contact?: string;
  host?: string;
}

export function legalFacts(env: Record<string, string | undefined>): LegalFacts {
  return {
    publisher: env.LEGAL_PUBLISHER?.trim() || undefined,
    contact: env.LEGAL_CONTACT?.trim() || undefined,
    host: env.LEGAL_HOST?.trim() || undefined,
  };
}

// The processors the Privacy notice names, which change with each instance:
// PRIVACY_MAIL_PROCESSOR (who sends the Sign-in Codes) and, on an instance
// with backups (BACKUP_S3_ENDPOINT, docs/backups.md), PRIVACY_BACKUP_PROCESSOR
// (where they go). Free text, shown as given in every language.
export interface PrivacyFacts {
  mailProcessor?: string;
  backups: boolean;
  backupProcessor?: string;
}

export function privacyFacts(env: Record<string, string | undefined>): PrivacyFacts {
  return {
    mailProcessor: env.PRIVACY_MAIL_PROCESSOR?.trim() || undefined,
    backups: Boolean(env.BACKUP_S3_ENDPOINT?.trim()),
    backupProcessor: env.PRIVACY_BACKUP_PROCESSOR?.trim() || undefined,
  };
}

// The https origin readers open, as given: the preview URL on a Coolify pull
// request preview, else PUBLIC_APP_ORIGIN. Undefined in local development.
function givenOrigin(env: Record<string, string | undefined>): string | undefined {
  return previewUrl(env) ?? (env.PUBLIC_APP_ORIGIN?.trim() || undefined);
}

// The origin of this instance for the absolute addresses of a page (the share
// preview of the Landing page), read from the environment as appEnvironment:
// readSettings has refused a wrong value at start. Undefined in local development.
export function publicOrigin(env: Record<string, string | undefined>): string | undefined {
  const origin = givenOrigin(env);
  return origin && URL.canParse(origin) ? new URL(origin).origin : undefined;
}

// A Coolify pull request preview gets the staging variables, so its
// PUBLIC_APP_ORIGIN names staging. Coolify gives the preview's own URL at
// deploy time; the origin still never comes from the request (ADR 0013).
// Coolify puts the URL with its scheme in COOLIFY_URL or COOLIFY_FQDN, by
// version, and the bare hostname in the other. Several domains: the first.
function previewUrl(env: Record<string, string | undefined>): string | undefined {
  if (!isPreview(env)) return undefined;
  return [env.COOLIFY_URL, env.COOLIFY_FQDN].map((value) => value?.split(',')[0]?.trim()).find((value) => value?.includes('://'));
}

function isPreview(env: Record<string, string | undefined>): boolean {
  return /^pull\/\d+\/head$/.test(env.COOLIFY_BRANCH ?? '');
}

// Which instance this is, for the environment badge and the app icons.
// APP_ENV says production or staging; a Coolify pull request preview (which
// gets the staging variables) and the dev server name themselves. A built
// image with no APP_ENV counts as staging, so a missing value shows a badge.
export type AppEnv = 'production' | 'staging' | 'preview' | 'local';

export function appEnvironment(env: Record<string, string | undefined>): AppEnv {
  if (env.NODE_ENV === 'development') return 'local';
  if (isPreview(env)) return 'preview';
  return env.APP_ENV?.trim() === 'production' ? 'production' : 'staging';
}

function isHttpsOrigin(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

function isPrivateEs256Jwk(value: string): boolean {
  try {
    const jwk = JSON.parse(value) as Record<string, unknown>;
    return jwk.kty === 'EC' && jwk.crv === 'P-256' && typeof jwk.d === 'string' && typeof jwk.kid === 'string';
  } catch {
    return false;
  }
}

let cached: Settings | undefined;

// The settings of this process, read once.
export function settings(): Settings {
  cached ??= readSettings(process.env);
  return cached;
}
