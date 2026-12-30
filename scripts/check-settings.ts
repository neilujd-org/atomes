// Stops the start when a required setting is missing or wrong, with a clear
// message, before the server listens (ADR 0013). Runs with Node alone (type
// stripping), in the Docker image and in `bun run phone`.
//
// Usage: node scripts/check-settings.ts
import packageJson from '../package.json' with { type: 'json' };
import { appEnvironment, push, readSettings, SettingsError } from '../src/lib/server/settings.ts';

try {
  const { appOrigin, smtpUrl, landingPage, accessRequests, spaces } = readSettings(process.env);
  const client = appOrigin ? `confidential client on ${appOrigin}` : 'loopback client (local development)';
  // The host only: SMTP_URL holds a password.
  const mail = smtpUrl ? `Sign-in Codes sent through ${new URL(smtpUrl).host}` : 'Sign-in Codes kept in the dev outbox';
  const landing = landingPage ? 'Landing page on /welcome' : 'no Landing page';
  const requests = accessRequests ? 'Access Requests on /request-access' : 'no Access Requests';
  const space = spaces ? 'Spaces on' : 'Spaces off';
  const alerts = push(process.env) ? 'New Volume alerts on' : 'New Volume alerts off (no PUSH_* keys)';
  console.log(`Atomes settings are fine: ${appEnvironment(process.env)}, version ${packageJson.version}, ${client}, sign-up by Invite, ${mail}, ${landing}, ${requests}, ${space}, ${alerts}.`);
} catch (error) {
  if (!(error instanceof SettingsError)) throw error;
  console.error(error.message);
  process.exit(1);
}
