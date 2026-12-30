This guide is for a reader who wants their AT Protocol Account on a server that they control, and for an instance operator who helps them. It tells how to host a PDS, make an AT Protocol Account on it, and use that account in Atomes. It also tells what a Space is and what it will do in Atomes.

A PDS (Personal Data Server) is the server that keeps the records of an AT Protocol Account. Bluesky runs the largest PDS (`bsky.social`). You can run your own PDS: the records of your AT Protocol Account are then on your server.

You do not host a Space. A Space is a part of an AT Protocol Account, so your PDS hosts it ([GLOSSARY](https://github.com/neilujd-org/atomes/blob/main/GLOSSARY.md), "Space"). When your PDS is up to date, it can hold a Space.

## What a PDS does in Atomes

| | Today | With "M17 · Spaces" ([ADR 0024](https://github.com/neilujd-org/atomes/blob/main/docs/adr/0024-library-in-the-readers-own-space-on-request.md), proposed) |
|---|---|---|
| Sign in | You sign in with your handle, on the page of your PDS. Atomes never sees your password. | Same. |
| Public Profile | When your Audience is Public, Atomes can publish what your Profile shows on your AT Protocol Account, and with Statistics on, the number of books you own and the number you read each year (Settings, "Also publish on my AT Protocol Account"). | Same. |
| Library | The Atomes instance keeps your whole Library. Nothing goes to your PDS without the publish switch. | You can press "Copy to my Space". Your Space is then the home of your Library, and the instance keeps a working copy. |

The Atomes instance always keeps your full Library, also with a Space: the nightly watch, Gift Check, Guests and the Shared Audience run on the server ([ADR 0024](https://github.com/neilujd-org/atomes/blob/main/docs/adr/0024-library-in-the-readers-own-space-on-request.md), "Where the Library lives"). A PDS of your own gives you control of your AT Protocol Account and of what Atomes publishes. It does not hide your Library from the Atomes instance.

## Choose: a hosted PDS or your own

| | A hosted PDS | Your own PDS |
|---|---|---|
| Work | Make an account on a website. | Rent a server, set DNS, install, update, back up. |
| Who can read your records | The host. Public records: everyone. | You. Public records: everyone. |
| Spaces | Bluesky, Self Hosted Social, Eurosky, Blacksky and Northsky turned Spaces on at the public beta ([post](https://atproto.com/blog/the-spaces-public-beta-is-now-live)). | Yes, with a PDS release of 1 December 2026 or later ([post](https://atproto.com/blog/getting-ready-for-the-spaces-public-beta)). |
| If the server stops | The host repairs it. | You repair it. Atomes still has your Library. |

Community lists of PDS hosts that accept new accounts: [openpds](https://tangled.org/tijs.org/openpds), [pdslist](https://tangled.org/danielmorrisey.com/pdslist). They do not say which hosts have Spaces.

If a hosted PDS is enough for you, make your account there and go to [Use your account in Atomes](#use-your-account-in-atomes).

## 1. Rent the host

The [PDS README](https://github.com/bluesky-social/pds) asks for:

- A server with a public IPv4 address, and a DNS name that you control.
- Ports 80/tcp and 443/tcp open to the internet. Port 80 is only for the TLS certificate check; port 443 serves the PDS.
- Recommended: Ubuntu 24.04, 1 GB RAM, 1 CPU core, 20 GB SSD, amd64 or arm64. This is enough for 1 to 20 accounts.

The installer assumes a new server with no other web server and nothing else on port 80 or 443 ([README](https://github.com/bluesky-social/pds)). So do not install it on the host of Coolify or of an Atomes instance: their proxy already uses ports 80 and 443. For Coolify, see [Rules and pitfalls](#rules-and-pitfalls).

Open port 22 (SSH) to your own IP address only.

## 2. Point DNS to the host

Make two A records to the IP address of the server, for example with a TTL of 600:

| Name | Type | Value |
|---|---|---|
| `pds.example.com` | A | the server IP |
| `*.pds.example.com` | A | the server IP |

The wildcard record gives each account a handle under your PDS, for example `alice.pds.example.com`. Each account on the PDS needs it.

## 3. Install the PDS

On the server:

```sh
curl https://raw.githubusercontent.com/bluesky-social/pds/main/installer.sh > installer.sh
sudo bash installer.sh
```

The installer asks for the DNS name (`pds.example.com`), an admin email address, and optionally a first account. It installs Docker and a `pds` systemd service. Caddy runs in the Docker compose file and gets the TLS certificate. Watchtower updates the PDS automatically ([README](https://github.com/bluesky-social/pds)).

Check that the PDS is online: open `https://pds.example.com/xrpc/_health`. It answers with its version, for example `{"version":"…"}`.

## 4. Set the mail

The PDS sends mails to its accounts (address check, password reset). Add these two lines to `/pds/pds.env`, then run `sudo systemctl restart pds`:

```sh
PDS_EMAIL_SMTP_URL=smtps://<user>:<password>@<smtp host>/
PDS_EMAIL_FROM_ADDRESS=pds@example.com
```

Encode the special characters of the user and the password in the URL (percent-encoding) ([README](https://github.com/bluesky-social/pds)). The SMTP provider of your Atomes instance can also send these mails.

## 5. Make your account

`pdsadmin` is deprecated. Its commands now run `goat` in the `pds` container ([pdsadmin help](https://raw.githubusercontent.com/bluesky-social/pds/main/pdsadmin/help.sh)):

```sh
# Make an account
sudo docker exec pds goat pds admin account create \
  --email alice@example.com --handle alice.pds.example.com --password '<password>'

# Make an invite code, for a person who makes their account on your PDS
sudo docker exec pds goat pds admin create-invites
```

To use your own domain as a handle (for example `alice.example.com`), add a DNS TXT record `_atproto.alice.example.com` with the value `did=<your DID>`, or serve your DID as plain text at `https://alice.example.com/.well-known/atproto-did` ([handle spec](https://atproto.com/specs/handle)). Then change the handle of the account.

Your PDS tells the network about new records: `PDS_CRAWLERS` is `https://bsky.network` by default. To ask for a crawl again: `sudo docker exec pds goat relay host request-crawl pds.example.com`.

### Move an existing Bluesky account instead

You can move an existing account to your PDS and keep its DID, its followers and its records ([account migration guide](https://atproto.com/guides/account-migration)). This is not easy to undo: after the DID update, the old PDS may help you only for 72 hours. Read the whole guide first, and keep a rotation key of your own. Atomes needs nothing more after the move: your DID does not change, so your Atomes Account stays linked.

## Use your account in Atomes

Atomes does not limit which PDS a reader uses. A self-hosted PDS needs no setting on the Atomes instance. The instance only needs to reach your PDS over HTTPS, because it finds your PDS from your handle.

### Sign in with it

1. Open the sign-in screen of the instance and press "Bluesky or another AT Protocol account".
2. Type your handle, for example `alice.pds.example.com`.
3. Sign in on the page of your PDS and allow Atomes. It asks only who you are, and no permission to write, unless you publish your Profile (below).

A new Account needs an Invite (`SIGN_UP=invite`), as with any other sign-in.

### Link it to an existing Account

If you already have an Account (with a Sign-in Code by email):

1. Open Settings and press "Link a Bluesky account".
2. Type your handle and sign in on the page of your PDS.

An Account has one AT Protocol Account. There is no unlink: once linked, the row goes away from Settings, and Atomes has no way to change it today. Link the handle that you want to keep.

### Publish your Public Profile on it

1. In Settings, set your Audience to Public and give a display name.
2. Turn on "Also publish on my AT Protocol Account" and confirm. The first time, your PDS asks you to allow Atomes to write these records; then you come back to Settings and Atomes publishes.

Atomes then writes what your Profile shows to these collections of your AT Protocol Account: `app.atomes.copy`, `app.atomes.readingStatus`, `app.atomes.follow`, `app.atomes.toBuy` and `app.atomes.profile`. Loans, Labels, Hidden marks, Guests and Gift Check settings never leave Atomes. With Statistics on, `app.atomes.profile` also holds the number of books you own and the number you read each year, without the Works you Hide. These records are public: anyone can read them, also on your own PDS.

When you leave Public or stop publishing, Atomes turns the switch off and asks your PDS to delete every record that it published. A delete is only a request: other apps may have kept a copy. While you publish, each sign-in with your AT Protocol account asks for this permission again: a new sign-in replaces the permissions of the one before.

Your PDS does not need the Atomes lexicons: it keeps records of a type it does not know. The owner publishes them so that other apps can read the records ([ADR 0010](https://github.com/neilujd-org/atomes/blob/main/docs/adr/0010-library-records-and-catalog-identifiers.md)).

## The Space (M17)

Status on 20 December 2026: not built. [ADR 0024](https://github.com/neilujd-org/atomes/blob/main/docs/adr/0024-library-in-the-readers-own-space-on-request.md) is proposed and waits for spike 0008 (ATO-209). What follows is the plan, not the app.

- Your PDS needs Spaces: a reference PDS release of 1 December 2026 or later. It needs no new setting ([post](https://atproto.com/blog/getting-ready-for-the-spaces-public-beta)). Watchtower installs it if you keep the default install.
- In Settings, group "Your data", you will see "Copy to my Space". A reader whose PDS has no Spaces sees nothing.
- Atomes asks for the `space:app.atomes.library` permission only after that press, with a new sign-in on your PDS.
- The copy runs on the server in the background. Your Space then holds your Library: copies, Reading Statuses, Follows, To Buy, Labels and Loans. The instance keeps its copy. In a conflict, your Space wins.
- "Stop using my Space" stops the copy. The records stay in your Space; the sheet can also delete them.

A Space gives access control, not encryption: "Space data is not end-to-end encrypted (E2EE), and does not provide cryptographic guarantees of confidentiality" ([spec](https://atproto.com/specs/space)). The host of your PDS can read your Space. On your own PDS, that host is you.

## Keep it running

- **Updates**: Watchtower updates the PDS. To update by hand: `sudo docker compose --file /pds/compose.yaml pull`, then `sudo docker compose --file /pds/compose.yaml up --detach`.
- **Backups**: the PDS keeps all its data in `/pds`: the records and the keys of each account. Copy this folder to another place, and keep the copy secret.
- **Health**: `https://pds.example.com/xrpc/_health` answers when the PDS is up. When your PDS is down, you cannot sign in to Atomes with your handle, and publishing waits. Your Library on the instance does not change.

## Rules and pitfalls

- **Coolify.** Coolify has a [Bluesky PDS service](https://coolify.io/docs/services/bluesky-pds). Give it an HTTPS domain, and make the PDS settings match that domain. The page says nothing about the wildcard domain: we did not test handles under your PDS (`*.pds.example.com`) behind the Coolify proxy. Use a domain handle (section 5), or a separate host with the official installer.
- **One host, one proxy.** The official installer and Coolify both need ports 80 and 443. Do not put both on one host.
- **The handle must resolve.** Atomes finds your PDS from your handle. A wrong wildcard record, a wrong `_atproto` record or a PDS that is down gives "Could not reach your PDS. Try again later." on sign-in.
- **Session.** The Atomes session on your PDS lasts 2 years at most, and ends after 3 months with no use ([spike 0003](https://github.com/neilujd-org/atomes/blob/main/docs/spikes/0003-confidential-oauth-client.md)). Then sign in again with your handle. Publishing waits until you do.
- **Delete.** When you delete your Atomes Account, Atomes asks your PDS to delete what it published. If Atomes cannot reach your PDS, the sign-in screen tells you that records stay there: delete the `app.atomes.*` records yourself, or delete the account on your PDS.
- **Not encrypted.** Your PDS, a hosted PDS and a Space give access control, not encryption. Public records are public on every PDS.
