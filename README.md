<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/icons/atomes-icon-dark.svg">
    <img src="public/icons/atomes-icon.svg" alt="Atomes logo: three book spines, one missing" width="128">
  </picture>
</p>

# Atomes

A personal library tracker built on AT Protocol: what you own, what you have read, and which series have new volumes.

**Use it: [atomes.app](https://atomes.app)**, the project's production instance. A new Account needs an Invite.

To sign in with an AT Protocol Account on a PDS of your own, and to know what a Space will do: the in-app guide at `/self-host-pds` (Settings, "Host your own PDS"; source: [src/guides/self-host-pds.en.md](src/guides/self-host-pds.en.md)).

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/landing/en/library-desktop-dark.webp">
    <img src="public/landing/en/library-desktop-light.webp" alt="The Library on a desktop: filters by Reading Status, ownership and Label above a grid of book covers" width="860">
  </picture>
</p>

| Home | Series | Shelf Check | To Buy | Statistics |
| :-: | :-: | :-: | :-: | :-: |
| <picture><source media="(prefers-color-scheme: dark)" srcset="public/landing/en/home-phone-dark.webp"><img src="public/landing/en/home-phone-light.webp" alt="Home on a phone: books owned and not read yet, books reading now" width="160"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="public/landing/en/series-phone-dark.webp"><img src="public/landing/en/series-phone-light.webp" alt="A Series on a phone: Volumes owned, read and missing" width="160"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="public/landing/en/check-owned-phone-dark.webp"><img src="public/landing/en/check-owned-phone-light.webp" alt="Shelf Check on a phone: the scanned book is already in the Library" width="160"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="public/landing/en/to-buy-phone-dark.webp"><img src="public/landing/en/to-buy-phone-light.webp" alt="To Buy on a phone: the missing Volumes of a followed Series" width="160"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="public/landing/en/statistics-phone-dark.webp"><img src="public/landing/en/statistics-phone-light.webp" alt="Statistics on a phone: books read and added this year, by month" width="160"></picture> |

These are the Landing page screenshots: `bun run landing-shots` makes them again.

Start here: [docs/HANDOFF.md](docs/HANDOFF.md). Vocabulary: [GLOSSARY.md](GLOSSARY.md). Decisions: [docs/adr/](docs/adr/).

Licence: [AGPL-3.0](LICENSE). Lexicon definitions (`app.atomes.*`) are MIT, so any app can adopt them ([ADR 0006](docs/adr/0006-agpl-for-app-and-catalog-mit-for-lexicons.md)).

## Develop

Needs Node 22.23.4+ and [Bun](https://bun.sh).

```sh
bun install
bun run check   # type check
bun run test    # tests (not `bun test`)
bun run build   # Node server in dist/
bun run dev     # http://127.0.0.1:4321
bun run phone   # built app for a phone test over HTTPS
```

Test on a phone: [docs/phone-https.md](docs/phone-https.md).

### Sign in during development

The server signs readers in and keeps their Private records ([ADR 0012](docs/adr/0012-private-records-on-the-instance-until-spaces.md), [ADR 0013](docs/adr/0013-server-side-oauth-client-and-web-surface.md)). On `http://127.0.0.1:4321` it is a loopback OAuth client: no key, sessions of 2 weeks. It does not answer until `SESSION_ENCRYPTION_KEY` is set. Put it in `.env.local` at the repo root (Git ignores it; `bun run dev` reads it):

```sh
SESSION_ENCRYPTION_KEY=<openssl rand -base64 32>
```

- A new Account needs an Invite ([ADR 0016](docs/adr/0016-atomes-account-atproto-account-optional.md)). With the dev server running, `bun scripts/invite.ts` prints an Invite link: open it, then sign in. A reader who has an Account signs in with no Invite.
- Sign in with an email address: the dev server sends no mail. Type the address, then open `http://127.0.0.1:4321/dev/outbox?to=<address>` and copy the Sign-in Code of the last mail (404 when no mail went to that address, and in a built server).
- Do not set `PUBLIC_APP_ORIGIN` in `.env.local`: with it, the server is the confidential client of that origin and sign-in on `127.0.0.1` fails.
- Open `http://127.0.0.1:4321/`, not `localhost` (the server moves `localhost` pages to `127.0.0.1`). The app sends you to the sign-in screen. Sign in, add a book, reload: the book is there, read from `data/library.sqlite`.
- Check the settings without the server: `NODE_ENV=development node --env-file=.env.local scripts/check-settings.ts`. Without `NODE_ENV=development` it checks them as a built server, which needs `SMTP_URL` and `MAIL_FROM`.

## Run with Docker

One image runs the whole server ([ADR 0007](docs/adr/0007-one-docker-image-astro-node-and-sqlite.md)). The project's instances and self-hosters use the same image.

```sh
docker build -t atomes .
docker run -d --name atomes -p 4321:4321 -v atomes-data:/data \
  -e PUBLIC_APP_ORIGIN=https://atomes.example.org \
  -e SESSION_ENCRYPTION_KEY=… \
  -e OAUTH_PRIVATE_KEY='{"kty":"EC",…}' \
  -e SMTP_URL='smtps://user:password@smtp.example.org:465' \
  -e MAIL_FROM='Atomes <atomes@example.org>' atomes
```

The container stops at start, with a message that names each problem, when a required setting is missing or wrong. How to make the two keys: [docs/staging-coolify.md](docs/staging-coolify.md), step 8. Then make an Invite for each reader: `docker exec atomes node scripts/invite.ts` prints a link that works once and for 14 days. To manage Invites and Accounts in the app, give your Account the Admin role once it exists: `docker exec atomes node scripts/role.ts grant <your email address or DID>` (also `revoke` and `list`; [ADR 0020](docs/adr/0020-admin-role-and-admin-panel.md)). The admin panel is then at `/admin`, linked from Settings.

New Volumes come from a nightly watch ([ADR 0023](docs/adr/0023-new-and-upcoming-volumes-push-and-release-reports.md)): `node scripts/watch.ts` asks BnF once for the records it made each day since the last successful run (at most 7 days) and adds the Editions of known Edition Lines to the Catalog; with the `PUSH_*` keys, it then sends each device with New Volume alerts on one push that lists its new New Volumes. Run it once a night with the scheduler of your host, for example this cron line on the Docker host:

```sh
15 3 * * * docker exec atomes node scripts/watch.ts
```

It exits with code 1 when BnF or Inventaire fails; the next night asks the same days again. `--day YYYY-MM-DD` asks one given day and leaves the next nightly run unchanged.

Put an HTTPS reverse proxy in front of it (Coolify, Caddy, Traefik): sign-in needs the app on its https origin. The project's own staging runs on Coolify ([ADR 0011](docs/adr/0011-project-instances-run-on-self-hosted-coolify.md)): [docs/staging-coolify.md](docs/staging-coolify.md).

| Setting | Default | What it does |
| --- | --- | --- |
| `PUBLIC_APP_ORIGIN` | not set | The https origin readers open, for example `https://atomes.example.org`. Without it, the server is a loopback client for `http://127.0.0.1` (development only). On a Coolify pull request preview (`COOLIFY_BRANCH=pull/<n>/head`), the preview URL that Coolify gives replaces it. |
| `SIGN_UP` | `invite` | Who may make an Account. `invite`: only with an Invite (`node scripts/invite.ts`); a reader who has an Account signs in with no Invite, others see "You need an Invite" and the instance keeps nothing for them. `open` is not built yet: the server refuses to start with it. |
| `PREVIEW_ACCOUNT_EMAIL` | not set | On a Coolify pull request preview only: one email address. At start, the server makes an Account with it if none has it, so the owner signs in there with a Sign-in Code and no Invite. Staging and production ignore it, but a preview gets the staging variables: set it on staging. |
| `LANDING_PAGE` | `off` | `on`: a visitor with no session who opens the instance sees the Landing page at `/welcome` (what Atomes is, the AT Protocol, self-hosting, credits). `off`: `/welcome` answers 404 and the instance opens on sign-in. A reader with a saved Account always opens Home. Any other value stops the start. |
| `ACCESS_REQUESTS` | `off` | `on`: a person with no Account can send an Access Request (an email address and an optional message) from `/request-access`, linked from the Landing page and the sign-in screen, and an Admin approves or declines it in the admin panel ([ADR 0025](docs/adr/0025-access-requests.md)). The form gives the same answer for every address and sends no mail; an approval adds the Account and sends one mail (needs `LEGAL_CONTACT`). A request with no answer goes after 30 days, and the Privacy notice gets a section about it. `off`: `/request-access` answers 404 and nothing links to it. Any other value stops the start. |
| `SPACES` | `off` | `on`: Settings "Your data" shows the Space line (ADR 0024): "Copy to my Space" for a reader whose PDS has Spaces (no action yet: the copy comes later), a line that asks a reader with no linked AT Protocol Account to link one, and nothing when the PDS has no Spaces. The server then asks each PDS once a day whether it has Spaces (`com.atproto.space.listSpaces`, no session). `off`: nothing about Spaces, and no call. Any other value stops the start. |
| `LEGAL_PUBLISHER`, `LEGAL_CONTACT`, `LEGAL_HOST` | not set | The Legal notice at `/legal`, which French law asks of a public site: who publishes the instance (a name), how to reach them (an email address), and the host's company name, postal address and phone. `LEGAL_PUBLISHER` and `LEGAL_CONTACT` also name the operator and the contact in the Privacy notice at `/privacy`. Shown as given, in both languages. A missing one shows as "not given yet" on the page; the start does not stop. With no `LEGAL_CONTACT`, an Admin cannot add an Account: the mail to the person must say who to write to. |
| `PRIVACY_MAIL_PROCESSOR`, `PRIVACY_BACKUP_PROCESSOR` | not set | The providers the Privacy notice at `/privacy` names: who sends the Sign-in Codes (the SMTP provider), and where the backups go. The backup one shows only on an instance with backups (`BACKUP_S3_ENDPOINT`, [docs/backups.md](docs/backups.md)); with none, the notice says no copy of the Library leaves the server. Free text, shown as given in both languages: write names and places only, for example `Scaleway (Transactional Email, Paris, France)`. A missing one shows as "not given yet". |
| `RYBBIT_SCRIPT_URL`, `RYBBIT_SITE_ID` | not set | Audience measurement with [Rybbit](https://rybbit.com) (no cookie): the https URL of the `script.js` of your Rybbit instance, for example `https://analytics.example.org/api/script.js`, and the site ID Rybbit gives. Set both: every page then loads the script, the Content-Security-Policy lets it reach that host, and the Privacy notice at `/privacy` names it. Set neither: no script, no request to another host. One without the other, an http URL or a site ID that is not letters and digits stops the start. |
| `PUSH_PUBLIC_KEY`, `PUSH_PRIVATE_KEY` | not set | New Volume alerts by Web Push ([ADR 0023](docs/adr/0023-new-and-upcoming-volumes-push-and-release-reports.md)): the VAPID key pair that `node scripts/push-keys.ts` prints (base64url). Set both: Settings shows "New Volume alerts on this device", the nightly watch sends at most one push per device a night, and the Privacy notice tells what a push subscription holds and names the push services (Apple, Google, Mozilla, Microsoft). Set neither: no push, the switches are hidden, and the rest works. One without the other, or two keys that are not one pair, stops the start. A new pair ends every subscription. |
| `SESSION_ENCRYPTION_KEY` | required | 32 random bytes in base64. Encrypts OAuth tokens and DPoP keys in `auth.sqlite`. A new key signs every reader out. |
| `OAUTH_PRIVATE_KEY` | required with `PUBLIC_APP_ORIGIN` | The confidential client's ES256 private key, a JWK with a `kid`, as one line of JSON. Its public part is served at `/oauth/jwks.json`. |
| `SMTP_URL` | required | The SMTP server that sends Sign-in Codes, as `smtps://user:password@host:465` (or `smtp://…:587` with STARTTLS). Through Nodemailer, so any provider works; first choice Scaleway Transactional Email ([ADR 0016](docs/adr/0016-atomes-account-atproto-account-optional.md)). The start log names its host only. Not used by the dev server, whose mails go to `/dev/outbox`. |
| `MAIL_FROM` | required | The sender of the mails, for example `Atomes <atomes@example.org>`. Its domain must be verified at the SMTP provider (SPF, DKIM), or the mails land in spam. |
| `PORT` | `4321` | Port the server listens on inside the container. |
| `HOST` | `0.0.0.0` | Address the server listens on. |
| `DATA_DIR` | `/data` | Folder for all saved state: `catalog.sqlite`, `library.sqlite` (readers' Private records) and `auth.sqlite` (sign-in sessions). Mount a persistent volume here. |

- Health check: `GET /health` opens `library.sqlite`, `auth.sqlite` and `catalog.sqlite`, so their migration steps run, then answers `200`; `503` when a file cannot open, a step fails or a setting is wrong (the log says why). The first one after a start also repairs reader records that name a Work the Catalog dropped ([ADR 0010](docs/adr/0010-library-records-and-catalog-identifiers.md), amendment 2026-11-21). The image has a Docker `HEALTHCHECK` that calls it with `wget`.
- The server runs as user `node` (uid 1000). A named volume works as is; a host folder must be writable by uid 1000.
- The image holds no secrets: give every setting at run time.

## Releasing

Releases are automated (`.github/workflows/release.yml`, `scripts/release.ts`). A release deploys production.

1. **PR title** is a Conventional Commit, with the milestone or the Orbit ticket as scope. It sets the version bump: `feat(M14): …` gives New (minor), `fix(ATO-123): …` gives Fix (patch), `perf:` and `refactor:` give Improvement (patch), `!` after the type or a `BREAKING CHANGE:` line gives Breaking change (major). `docs:`, `ci:`, `chore:`, `test:`, `build:`, `style:` and `revert:` give Maintenance: listed by title only (even with `none`), with no version bump of their own. The `pr-title` check enforces it.
2. **`## Release notes`** at the end of the PR body is the text for readers (`.github/pull_request_template.md`). Write `none` to keep the PR out of the notes; leave it empty to use the title only. A breaking change needs a `### Migration` part. A step on production before the deploy (a Coolify setting, a script) goes in a `### Before you deploy` part: it goes to the release PR, not to the notes.
3. PRs are **squash merged**. After each merge to `main`, a bot opens or updates the release PR `chore(release): vX.Y.Z` (branch `release/next`): the next version in `package.json`, the **Before you deploy** steps of the merged PRs, the notes, and the `no-test-needed:` line and **Hand test scenario** that the Gaffer Gates read. Write an optional intro between its highlights markers; do not change the rest by hand. The `pr-title` check refuses a release PR whose title names another version than its `package.json`.
4. **Merging the release PR** tags the commit `vX.Y.Z`, publishes the GitHub Release, then pushes the commit to the `production` branch, which the production Coolify app follows (`docs/staging-coolify.md`, step 12). Do the **Before you deploy** steps first. Settings and the start log show the version. What's new (`/changelog`, linked from Settings and the Landing page footer) reads the GitHub Releases and shows each one by category.

Set-up, once: a fine-grained token (this repository only; Contents and Pull requests: read and write) in the `RELEASE_TOKEN` secret, so CI runs on the release PR. Run `scripts/setup-release-token.sh`: it walks you through it, checks the token and saves the secret. Run it again to renew the token before it expires.

GitHub lists each deploy under **Deployments**, in three environments: `production` (the `publish` job of `release.yml`, https://atomes.app), `staging` (each push to `main`, https://staging.atomes.app) and `preview` (each pull request from a branch of this repository, `https://<pr number>.staging.atomes.app`; `.github/workflows/deployments.yml`). Coolify does the deploys: a green Deployment means Coolify got the push, not that its deploy passed. Its health check result is in Coolify.

The first release, v1.0.0, is a release PR made by hand: before it, there is no tag and no release commit, and the bot says "No release yet".
