# Backups of the Library and the Catalog

Every hour, the production instance sends an encrypted copy of `library.sqlite` and `catalog.sqlite` to a Cloudflare R2 bucket in the EU jurisdiction (ADR 0011, amendment 2026-11-09). This page tells how to set it up, how to restore, and keeps the log of restore tests.

## How it works

- A Coolify **Scheduled Task** runs `node dist/backup.mjs backup` in the app container every hour.
- For each file in `DATA_DIR`, the command writes a consistent copy with SQLite `VACUUM INTO`, compresses it with gzip and encrypts it with AES-256-GCM. Then it puts it in the bucket as `<stamp>/<file>.gz.enc`, for example `2026-11-09T15-00-00Z/library.sqlite.gz.enc`. The stamp is the UTC time of the run.
- The databases are in WAL mode, so the server keeps writing while the copy is made.
- The command is in the image (ADR 0007), but it runs only when the task calls it. A self-hoster who does not set it up is not affected.
- Up to one hour of changes can be lost. The Library file cannot be rebuilt. The Catalog file is a cache: the sources can rebuild it, so its backup only saves time.

Cost, from [R2 pricing](https://developers.cloudflare.com/r2/pricing/) (2026-10-30): 10 GB-month of storage, 1 million Class A operations (`PutObject`) and 10 million Class B operations (`GetObject`) are free each month, and egress is free. Two `PutObject` operations each hour come to about 1,500 a month. If the two compressed files are 1 MB together, 30 days of hourly copies are about 0.7 GB. Both numbers are far below the free tier. Cover Photos (ADR 0003, amendment 2026-12-22) are in `library.sqlite`: each is a JPEG of about 100 KB that gzip barely compresses, so 1,000 photos add about 0.1 GB per copy, about 70 GB for 30 days of hourly copies. That is above the free tier (about 0.9 USD a month at 0.015 USD per GB-month): watch the bucket size when readers start to add them.

## The settings

All five settings are **Runtime only** variables of the **production** app in Coolify. They are never in the repository or in CI.

| Name | Value |
| --- | --- |
| `BACKUP_S3_ENDPOINT` | `https://<account id>.eu.r2.cloudflarestorage.com`: the endpoint of a bucket in the EU jurisdiction ([S3 API](https://developers.cloudflare.com/r2/api/s3/api/), [data location](https://developers.cloudflare.com/r2/reference/data-location/)) |
| `BACKUP_S3_BUCKET` | the bucket name, for example `atomes-production-backups` |
| `BACKUP_S3_ACCESS_KEY_ID` | **Access Key ID** of the R2 API token |
| `BACKUP_S3_SECRET_ACCESS_KEY` | **Secret Access Key** of the R2 API token |
| `BACKUP_ENCRYPTION_KEY` | 32 random bytes in base64: `openssl rand -base64 32` |

Add `PRIVACY_BACKUP_PROCESSOR` too: `Cloudflare R2 (Cloudflare, Inc., EU)`, true only for a bucket in the EU jurisdiction (step 1). The Privacy notice names it as the place of the backups, as soon as `BACKUP_S3_ENDPOINT` is set (README settings table).

**Keep `BACKUP_ENCRYPTION_KEY` in your password manager too.** If the host is lost, Coolify and its settings are lost with it. Without this key, no backup can be decrypted.

## Set it up

1. **Create the bucket.** In the Cloudflare dashboard, open **R2 object storage** and create a bucket, for example `atomes-production-backups` ([create buckets](https://developers.cloudflare.com/r2/buckets/create-buckets/)). Under **Location**, choose **Specify jurisdiction**, then **European Union (EU)**: only a jurisdiction keeps the objects in the EU. A location hint, such as Western Europe (WEUR), is a best effort and not a guarantee, so the Privacy notice cannot say "EU" for it ([data location](https://developers.cloudflare.com/r2/reference/data-location/)). The jurisdiction cannot change after the bucket exists. Keep the default storage class, **Standard**: the free tier does not apply to Infrequent Access.
2. **Delete old copies.** In the bucket, open **Settings > Object lifecycle rules** and add a rule for all objects that deletes them after **30 days** ([object lifecycles](https://developers.cloudflare.com/r2/buckets/object-lifecycles/)). Objects are removed within about 24 hours after that age.
3. **Create the API token.** On the **R2 object storage** page, next to **API Tokens**, select **Manage**, then **Create Account API token** ([authentication](https://developers.cloudflare.com/r2/api/tokens/)). Choose the **Object Read & Write** permission and scope it to this bucket only. Copy the **Access Key ID** and the **Secret Access Key**: the dashboard shows the secret only once. For `BACKUP_S3_ENDPOINT`, use the EU endpoint the token page gives, with `.eu.` in it: an EU bucket answers only there.
4. **Make the encryption key.** On your Mac, run `openssl rand -base64 32` and save the output in your password manager.
5. **Add the settings.** In the production app in Coolify, open **Environment Variables** and add the five settings from the table above, runtime only ([environment variables](https://coolify.io/docs/applications/configuration/environment-variables)). Then select **Restart**.
6. **Add the task.** In the production app, open **Scheduled Tasks**, select **+ Add** and fill in **New Scheduled Task** ([create a task](https://github.com/coollabsio/coolify-docs/blob/main/content/docs/core/automation/scheduled-tasks/create-a-task.mdx)):

   | Field | Value |
   | --- | --- |
   | Name | `Back up the Library and the Catalog` |
   | Command | `node dist/backup.mjs backup` |
   | Frequency | `0 * * * *` (every hour, at minute 0, in the server's timezone) |
   | Timeout | `300` (the default) |
   | Container | empty (the app has one container) |

   Select **Add task**. Coolify runs the command with `sh -c` inside the running app container.
7. **Run it once.** Open the task and select **Execute now**. Under **Recent executions**, the status changes to **Success** and the output shows `backup <stamp>: library.sqlite, catalog.sqlite`. In R2, the bucket has a `<stamp>/` folder with two objects.
8. **Get a message when a run fails.** If a run fails, the command exits with code 1 and prints `backup failed: <reason>`. In Coolify, open **Notifications**, select a channel, and under **Notification events > Scheduled tasks** choose **Scheduled Task Failure** ([notification events](https://github.com/coollabsio/coolify-docs/blob/main/content/docs/core/notifications/events.mdx)).

### Move the backups to a new bucket

For example, from a bucket with a location hint to one in the EU jurisdiction.

1. Do steps 1 to 3 for the new bucket.
2. In the production app in Coolify, change `BACKUP_S3_ENDPOINT`, `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY_ID` and `BACKUP_S3_SECRET_ACCESS_KEY`. Keep `BACKUP_ENCRYPTION_KEY`. Select **Restart**.
3. Do step 7: the new bucket has a `<stamp>/` folder with two objects.
4. Test a restore from the new bucket (Restore, below) and add a line to the restore log.
5. Delete the old bucket and its API token. Until then, the old copies are still in the old place.

Staging holds test data only and needs no backup. If you want one anyway, use a second bucket and a second token: the two instances must never write to the same bucket.

## Restore

Restore writes into a `DATA_DIR` that has no database file. It does not overwrite a file. Before it gives each file its final name, it decrypts it and checks it with `PRAGMA integrity_check`. If one file fails, it writes nothing.

1. **Find the stamp.** In R2, open the bucket and pick a folder, usually the latest one, for example `2026-11-09T15-00-00Z`.
2. **On the host** (`ssh root@<host>`), find the app container and its image:

   ```sh
   docker ps --format '{{.Names}}  {{.Image}}'          # pick the production app
   APP=<container name>
   IMAGE=$(docker inspect --format '{{.Config.Image}}' "$APP")
   ```

3. **Copy the backup settings** out of the container into a file only root can read:

   ```sh
   umask 077
   docker exec "$APP" env | grep '^BACKUP_' > /root/backup.env
   ```

   If the app container is gone, write `/root/backup.env` by hand from your password manager and the R2 token.

4. **Restore into a fresh volume:**

   ```sh
   docker volume create atomes-restore
   docker run --rm --env-file /root/backup.env -v atomes-restore:/data "$IMAGE" \
     node dist/backup.mjs restore <stamp>
   shred -u /root/backup.env
   ```

   It prints `restored <stamp> into /data: library.sqlite, catalog.sqlite`.

5. **Check the content:**

   ```sh
   docker run --rm -v atomes-restore:/data "$IMAGE" node -e \
     "const {DatabaseSync}=require('node:sqlite');console.log(new DatabaseSync('/data/catalog.sqlite').prepare('select count(*) n from edition').get())"
   ```

6. **After a test**, remove the volume: `docker volume rm atomes-restore`.

After a real loss, restore into the app's own volume instead:

1. In Coolify, **Stop** the production app. Find its volume with `docker volume ls`. The name holds the app's id, which is also in **Persistent Storage**.
2. Move the old files aside. Restore never overwrites, and the old files can still help:

   ```sh
   VOLUME=<app volume>
   docker run --rm -v "$VOLUME":/data "$IMAGE" sh -c 'mkdir -p /data/before-restore && mv /data/*.sqlite* /data/before-restore/'
   ```

3. Run steps 3 and 4 with `-v "$VOLUME":/data` instead of `-v atomes-restore:/data`.
4. **Start** the app. The server opens the restored files and makes new `-wal` and `-shm` files.

A restore brings back the Accounts deleted since the stamp, also those deleted for 2 years with no activity (ADR 0016, amendment 2026-12-22). The server deletes these again with the same rules: at its first health check after the start if they are still due, with no new mail when their warning in the backup is at least 30 days old.

## Before a one-off repair

A script that rewrites reader records, like `scripts/repair-shared-works.ts` (`docs/staging-coolify.md`, "Repair records on shared Works"), runs only after a fresh backup: run `node dist/backup.mjs backup` in the app Terminal and check that it prints `backup <stamp>: library.sqlite, catalog.sqlite`. If the repair goes wrong, restore that stamp into the app's own volume (above).

## Restore log

A restore into a fresh volume is done once before the first real record (ADR 0011). After each test, add a line here.

| Date | Stamp restored | Files | Checked | By |
| --- | --- | --- | --- | --- |
| _not done yet_ | | | | |
