# On-prem production

Since 14 Nov 2026 production runs on our own server. The website is on Vercel; everything behind
`/api` runs in Docker on a Linux VM on the office's Dell T360.

```
browser ──> https://glr-hub.com (Vercel: the website)
                 │  /api/* is rewritten to
                 ▼
            https://api.glr-hub.com ──> Cloudflare Tunnel ──> VM: nginx (web) ──> backend ──> Postgres (db)
```

| Piece | Where | Notes |
|---|---|---|
| Website | Vercel project `glr-hub`, deploys `main` | Root Directory is `frontend/`, so **`frontend/vercel.json` is the config Vercel uses**. Keep the root `vercel.json` the same. |
| API address | `api.glr-hub.com` | Cloudflare Tunnel `glr-hub`, one route: `api.glr-hub.com → http://web:80` |
| Server | Hyper-V VM `GLR-ERP-PROD` on the Windows host, Ubuntu 24.04 | User `glradmin`, repo at `~/glr`, stack in `~/glr/ops/onprem` (compose project `onprem`) |
| Containers | `db` Postgres 17 (database `hris`), `backend` (`ghcr.io/waritctd/glr-hr-backend:$GLR_IMAGE_TAG`), `web` nginx, `tunnel` cloudflared | `web` answers `/api/` only; every other path is a 404 |
| Settings | `~/glr/ops/onprem/.env` on the VM | Never in git. Template: `.env.example` |
| Backups | Nightly 02:30 (Bangkok) to a share on the Windows host, mounted at `/mnt/glr-backup`, and encrypted to AWS S3 | Database dump + uploaded files, 30 days kept; one a month kept 7 years in S3 |
| Recovery to a chosen minute | WAL files go to S3 all day ([Point-in-time recovery](#point-in-time-recovery)) | About the last 7 days |
| If the server is lost | [Running in AWS](#if-the-server-is-lost-running-in-aws) from the S3 copies | Nothing rented until then |
| Old address | `glr-portal.com` | Redirects (307) to `glr-hub.com`, from both `vercel.json` files |
| Old hosting | Render service `gl-r-erp` **suspended**, Supabase project kept as-is | Rollback only. Never un-suspend Render while the server is live: both would run jobs and send emails. |

All commands below run on the VM from `~/glr/ops/onprem` unless stated.

## Getting in

- **The VM**: join the team's Tailscale network, then `ssh glradmin@glr-erp-prod`. SSH accepts keys
  only. To add a person, append their public key (one `ssh-ed25519 …` line) to
  `~/.ssh/authorized_keys` with `>>`, never `>`. To remove them, delete the line.
- **`sudo`** needs `glradmin`'s password; ask the owner.
- **Locked out of SSH**: on the Windows host, Hyper-V Manager → `GLR-ERP-PROD` → Connect, and log in
  on the console. Type by hand: pasting through remote-desktop tools garbles symbols.
- **The Windows host** (Hyper-V, checkpoints, the attendance agent) is not on Tailscale. Open its
  desktop through the usual remote-desktop route. Hyper-V commands only work there: if
  `Get-VM` finds nothing, run `hostname` and check you are on the host, not your own PC.

## Releasing a new version (backend image + frontend)

The backend ships as a Docker image that contains the licensed Thai fonts used in quotation and
payroll PDFs. The fonts are not in git, so the image is built on the machine that has them in
`backend/fonts/`, never by CI. The website is built by Vercel from `main`.

**Order: backend first, then frontend.** The new website may call API endpoints that only the new
backend has. The old website keeps working against the new backend for the few minutes in between,
as long as the release does not remove or rename an endpoint the old one uses.

### 1. Pick a tag

The release's version number with a `v` in front, for example `v2.3.0`. Which number goes up is in
[`docs/versioning.md`](../../docs/versioning.md); the same number is the image tag, the git tag on
`main` and the number in the release mail. Releases before 20 Nov 2026 used date tags such as
`v2026-11-12d`. Never reuse or overwrite a tag: it is the record of what runs.

### 2. Build and push the image (on the Mac with the fonts)

Check out the exact commit you are releasing (the head of the release PR into `main`), then:

```bash
docker login ghcr.io -u <github-user>          # once; a classic PAT with write:packages
export GLR_IMAGE_REPO=ghcr.io/waritctd/glr-hr-backend
./scripts/build-push-backend-image.sh v2.3.0
```

The script builds for `linux/amd64` (the server's CPU, also on Apple-silicon Macs), fails if a font
face is missing or substituted, stamps the image with the git commit, and pushes it. Check the
stamp matches what you meant to release:

```bash
docker image inspect ghcr.io/waritctd/glr-hr-backend:v2.3.0 \
  --format '{{.Architecture}} {{index .Config.Labels "org.opencontainers.image.revision"}}'
```

### 3. Get the image onto the server

Either way works; the second is what we used on cutover night.

- **Pull on the server** (needs a one-time `docker login ghcr.io` on the VM with a PAT that has
  `read:packages`):
  ```bash
  docker pull ghcr.io/waritctd/glr-hr-backend:v2.3.0
  ```
- **Copy from the Mac over SSH** (no registry login on the server; about 1.8 GB, a few minutes over
  Tailscale):
  ```bash
  docker save ghcr.io/waritctd/glr-hr-backend:v2.3.0 | gzip -1 \
    | ssh glradmin@glr-erp-prod 'gunzip | docker load'
  ```
  On an Apple-silicon Mac, an image pulled from ghcr needs `docker pull --platform linux/amd64 …`
  first, or the pull fails with "no matching manifest for linux/arm64".

Then check it on the server with the same `docker image inspect` line as in step 2: `amd64` and
the right commit.

**Keep a copy outside the office too**, after the release is live. If the server and the PC are both lost,
this is the only image [the machine in AWS](#if-the-server-is-lost-running-in-aws) can load:

```bash
docker save ghcr.io/waritctd/glr-hr-backend:v2.3.0 | gzip -1 > glr-hr-backend-v2.3.0.tar.gz
```

AWS console → S3 → the backup bucket → `images/` → Upload that file (about 700 MB), then delete it from the PC.

If the Mac's push to ghcr is refused (`denied`), copy the image over SSH as above and push it from
the server, whose login can write: `docker push ghcr.io/waritctd/glr-hr-backend:v2.3.0`. An
image that is only on the server cannot be rolled back to from the registry.

### 4. Deploy the backend (on the server)

Sign-ins survive a restart (sessions live in `hr.spring_session`), but requests during the ~1 minute
restart fail, so prefer a quiet hour. Exception: the FIRST deploy that includes this (v2.19.0) still
signs everyone out once, because the sessions it replaces were held in memory.

```bash
cd ~/glr/ops/onprem
./backup.sh                                                   # fresh backup first, always
sed -i 's|^GLR_IMAGE_TAG=.*|GLR_IMAGE_TAG=v2.3.0|' .env
docker compose up -d backend
docker compose logs -f backend                                # wait for "Started HrBackendApplication", then Ctrl+C
```

In the log, Flyway either says `Schema "hr" is up to date` or `Successfully applied N migrations`.
Note which: it decides how a rollback works (below). Then check:

```bash
docker compose exec web wget -qO- http://backend:8080/actuator/health            # {"status":"UP"}
curl -s -o /dev/null -w "%{http_code}\n" https://api.glr-hub.com/api/auth/me      # 401
```

### 5. Release the website

Merge the release PR into `main`. Vercel builds and deploys `glr-hub.com` in about a minute. Hard
refresh (Cmd/Ctrl+Shift+R), log in, and click through the changed screens. Open one quotation PDF
to confirm the Thai fonts.

### 6. Clean up

Do this after every release, once the new version is live and checked. An image built on the server
leaves unnamed build steps behind, and they fill the disk.

First confirm the new image is saved in the registry. An answer of `manifest unknown` means it is
not, so push it (step 3) before you go on:

```bash
docker manifest inspect ghcr.io/waritctd/glr-hr-backend:v2.3.0 > /dev/null && echo saved
```

Then clear the unnamed leftovers. Make sure no image build is running on the server. Never add `-a`:
that also deletes the previous image you need for a rollback.

```bash
df -h /
docker image prune                                            # asks first; unnamed, unused images only
df -h /
```

Keep the previous image for a quick rollback; remove older ones after a week:

```bash
docker image ls ghcr.io/waritctd/glr-hr-backend
docker ps -a --format '{{.Image}}  {{.Names}}'                # keep every image listed here
docker image rm ghcr.io/waritctd/glr-hr-backend:<old-tag>
```

Before you remove an old tag, run the same `docker manifest inspect` check on it. If the registry
does not have it, the server holds the only copy, so keep it.

`GLR_IMAGE_TAG` in the server's `.env` is the record of what runs. `render.yaml` is no longer used
for production.

### Rolling back a release

- **No new migration ran** (`Schema … is up to date` in step 4): put the previous tag back in
  `.env` and `docker compose up -d backend`. Revert the release PR to roll the website back.
- **Migrations ran** (`Successfully applied N migrations`): the old image may not work with the
  newer schema. Either fix forward with a new image, or restore the backup from step 4 (see
  [Restoring from a backup](#restoring-from-a-backup)). A restore loses everything written since
  that backup, so decide it explicitly.

## Changing settings

The backend reads `.env` only when its container is created:

```bash
nano .env
docker compose up -d backend          # recreates the backend; sign-ins survive
```

- Type secrets with `read -rs` rather than pasting them into an editor. A paste can carry an
  invisible carriage return, and once a token got pasted twice in a row.
  ```bash
  read -rs V        # type the line by hand, then paste the value and press Enter
  sed -i "s|^APP_MAIL_RESEND_API_KEY=.*|APP_MAIL_RESEND_API_KEY=$V|" .env; unset V
  ```
- `APP_CORS_ALLOWED_ORIGINS` must be `https://glr-hub.com,https://www.glr-hub.com`. The backend
  rejects a login whose page address is not on that list with `403 Invalid CORS request`.
- The `prod` profile refuses to start while a required setting is missing; the backend log names
  it. Missing optional ones (the BOT FX and holiday tokens) only switch those features off, with a
  warning at start.
- `BACKEND_HEAP` is the Java memory limit (default 2g; the server currently uses `1g` because the
  VM has about 3 GB).

### Payslip and certificate signer

Copy the signature PNG and the company stamp PNG to `~/glr/ops/onprem/private/` (gitignored, mounted read
only at `/app/private`), make them readable by the container, set the `APP_SALARY_*` values in `.env` (see `.env.example`), then
`docker compose up -d backend`. The signer's name, signature and the stamp never go into git.

## Updating the stack files from git

The server's clone is shallow, so update it with fetch + reset, not `git pull`:

```bash
cd ~/glr
git fetch --depth 1 origin main && git reset --hard FETCH_HEAD
cd ops/onprem
docker compose up -d                  # recreates only services whose config changed
```

A change to the `db` service recreates the database container too, even from `up -d backend`, and stops the
portal for about a minute. The first update that brings `pg_stat_statements` does this, so follow
**Turning the query counters on** in [Speed report](#speed-report) instead of the last line above, at a quiet hour.

For an nginx-only change you can reload instead of recreating:
`docker compose exec web nginx -t && docker compose exec web nginx -s reload`.
Don't hand-edit tracked files on the server. If you had to, `git checkout -- <file>` before the
next update.

## Website (Vercel)

- **Two `vercel.json` files.** Vercel builds from `frontend/`, so `frontend/vercel.json` decides the
  `/api` rewrite, the old-domain redirect and the security headers. Change both files together, or
  the root one drifts. On cutover night the `frontend/` one still pointed at Render, and every
  login failed with 503.
- **Maintenance page**: a `frontend/.env.production` containing `VITE_MAINTENANCE=true`, merged to
  `main`, swaps the whole site for a "being migrated" page. It is git-ignored, so add it with
  `git add -f`. Delete it and merge to bring the site back.
- **PR previews** are behind Vercel's login. To log in on one, temporarily add the preview's
  address to `APP_CORS_ALLOWED_ORIGINS` (see [Changing settings](#changing-settings)), test, then
  remove it again.
- **Domains** (Vercel → project → Settings → Domains): `glr-hub.com` connected to Production;
  `www.glr-hub.com` redirects (308) to it; `glr-portal.com` and `www.glr-portal.com` stay attached
  for the redirect.

## Cloudflare

| Record | Points to | Proxy |
|---|---|---|
| `glr-hub.com` | CNAME to the value Vercel shows under Domains | DNS only (grey) |
| `www.glr-hub.com` | the same CNAME | DNS only (grey) |
| `api.glr-hub.com` | Tunnel `glr-hub` | Proxied (orange) |

- The tunnel's token is `TUNNEL_TOKEN` in `.env`. The tunnel has one route:
  `api.glr-hub.com → http://web:80`.
- **Bot Fight Mode is off and there is no login rate-limit rule.** API requests arrive from
  Vercel's servers, so both would block normal users. Logins are still protected by the backend's
  own lockout: 5 failures per account and 20 per IP in 15 minutes, keyed on the visitor's real IP
  from `X-Forwarded-For`, which Vercel sets and nginx passes through.

## Backups

Installed on 14 Nov 2026 in `glradmin`'s crontab (`crontab -l`):

```
30 2 * * * flock -n /tmp/glr-backup.lock timeout 2h /home/glradmin/glr/ops/onprem/backup.sh >> /home/glradmin/glr-backup.log 2>&1
```

Each run makes `glr-YYYYmmdd-HHMMSS.dump` (the database, checked with `pg_restore -l`) and
`glr-uploads-YYYYmmdd-HHMMSS.tgz` (files stored on disk: commission, deposit, factory-quote and
special-money attachments), once for each of two places. Each place is tried even when the other fails:

- **The share**, `/mnt/glr-backup`. Only when both files are saved there does it delete files older than
  30 days. It writes nothing there if the share is not mounted, so dumps never fill the VM's own disk.
- **AWS S3**, when `GLR_AWS_BACKUP_BUCKET` is set in `.env`. The share is on the same machine as the
  server; this copy is not. Each file is made in `~/.glr-backup-staging`, encrypted with
  `GLR_BACKUP_PASSPHRASE` (gpg, AES256), uploaded and deleted from the VM. It needs 5 GB free on the VM's
  disk. The server's AWS key can only add files, so rules on the bucket delete them:

  | Folder in the bucket | Holds | Kept |
  |---|---|---|
  | `nightly/YYYY/MM/` | The dump, the uploads, and `glr-settings-*.tgz` (the server's `.env` and `private/`) | 30 days |
  | `monthly/YYYY-MM/` | The dump and the uploads of the first good run of each month, in Glacier Deep Archive | 7 years |
  | `base/` | `glr-base-*.tar.gz`, what [point-in-time recovery](#point-in-time-recovery) starts from | 8 days |
  | `wal/` | The WAL files `ship-wal.sh` sends all day | 9 days |
  | `images/` | The backend image of recent releases ([step 3](#3-get-the-image-onto-the-server)) | 90 days |

  Files from before 2 Jan 2027 are under `YYYY/MM/` with no folder in front. A file in `monthly/` takes up to
  48 hours to get back: in the console choose Restore on it first (Bulk), then download. Which month has its
  copy is noted in `~/.glr-backup-monthly` on the server; delete that file to make the next run keep one more.

⚠ **Without the passphrase nobody can open the S3 copies.** If the server is lost, its `.env` is lost with it,
and the copy of `.env` in S3 is locked with that same passphrase, so the owner keeps the passphrase somewhere
else too, such as a password manager. After changing it, keep the old one for as long as the monthly copies
made with it are kept.

**To turn on the S3 copy:** the two AWS keys and the region must be in `.env` (see
[Error alerts (AWS)](#error-alerts-aws)). Make a passphrase with `openssl rand -hex 32`, save it outside the
server, put it and the bucket name in `.env`, and run `./backup.sh`. Update the server's stack files first
(see [Updating the stack files from git](#updating-the-stack-files-from-git)): only the `docker-compose.yml` from
this version keeps the passphrase away from the backend container. One file may be at most 5 GB; past that the
upload refuses and the script needs a multipart upload.

**A missed backup sends an email**, once [Error alerts (AWS)](#error-alerts-aws) is set up: a run where
every place got both files reports `BackupOk`, and the alarm `glr-prod-backup-missed` notices when that does
not arrive. The log has one line for each place that failed. Until the alarm is set up nothing alerts, so check
`tail ~/glr-backup.log` and `ls -lt /mnt/glr-backup | head` weekly. The alarm does not open the files, so keep
doing the monthly restore test below. Run a backup by hand any time with `./backup.sh`; its tests are
`bash test_backup.sh`.

**If the share stays down for more than a day or two**, switch it off: put `env BACKUP_DIR=` before the path of
`backup.sh` in the cron line. Otherwise no run counts as good, the alarm stays on, and CloudWatch sends no second
email if the S3 copy then fails too. Remove it when the share is back.

The share is a folder on the Windows host, shared to a dedicated local Windows user. The mount
lives in `/etc/fstab`, with the credentials in `/root/.smb-glr-backup` (root-only):

```
//<host>/<share> /mnt/glr-backup cifs credentials=/root/.smb-glr-backup,uid=glradmin,gid=glradmin,file_mode=0600,dir_mode=0700,nofail,_netdev 0 0
```

**Restore test**, monthly, into a scratch database:

```bash
f=$(ls -t /mnt/glr-backup/glr-2*.dump | head -1)
docker compose exec -T db createdb -U postgres restore_test
docker compose exec -T db pg_restore -U postgres -d restore_test --no-owner --no-privileges --exit-on-error --single-transaction < "$f"
docker compose exec -T db psql -U postgres -d restore_test -At < counts.sql | head
docker compose exec -T db dropdb -U postgres restore_test
```

Do it with an S3 copy now and then ([how to get one](#from-the-s3-copy)). That also proves the passphrase
you saved is the right one.

## Error alerts (AWS)

`ship-events.sh` runs every minute. It sends new WARN and ERROR rows of `hr.app_event` to CloudWatch Logs,
where an alarm emails the owner about errors, then sends a `Heartbeat`. `backup.sh` sends `BackupOk`. The same
script reports the server's memory and disk, and a function in AWS checks the portal from outside: see
[Server health and the uptime check](#server-health-and-the-uptime-check).

- **Sent:** time, level, logger or job name, the log template with its `{}` still empty, exception class names,
  stack frames, the request's correlation id, a job's duration, and the image tag.
- **Never sent:** the finished log message, the exception message and the thread name. They can hold a name, a salary
  or an ID number. Read them on the server or on the activity log page; the event's `id` is the row in
  `hr.app_event`.
- **Browser errors** (kind `UI`) send the route pattern (`/tickets/:id`), the error class and file:line:column frames. The
  page address, browser, screen size, browser app version and person stay in `hr.app_event`, as does the message.
- An event from a library (Spring, Tomcat) has no template, because libraries often put the values in the text first.

**Setting it up.** The backend must already run a version that has `hr.app_event.message_pattern` (migration V318).

1. Fill in the five `GLR_AWS_*` lines in `.env` (see `.env.example`, and type the secret with `read -rs` as in
   [Changing settings](#changing-settings)). The backend does not use them, so it needs no restart. While the keys are
   blank the script does nothing.
2. Run `./ship-events.sh` once. No output means it worked: the first run only notes where to start, never sends old
   rows, and sends the first heartbeat.
3. Add the cron line (`crontab -e`):
   ```
   * * * * * flock -n /tmp/glr-ship-events.lock timeout 5m /home/glradmin/glr/ops/onprem/ship-events.sh >> /home/glradmin/glr-ship-events.log 2>&1
   ```
4. The alarms `glr-prod-server-silent` and `glr-prod-backup-missed` were made with their actions off, so they would
   not send email before there was any data. In CloudWatch, turn on the actions of the first after the first `Heartbeat`
   arrives, and of the second after the first `BackupOk` (the next nightly backup, or `./backup.sh`).

**Checking it.** `tail ~/glr-ship-events.log` has a line for each batch sent and each failure, and nothing for a quiet
minute. `~/.glr-ship-events/cursor` holds the id of the last event sent. In CloudWatch, the log stream has this
server's host name. The tests are `bash test_ship_events.sh`.

- Events that could not be sent wait for the next run. The heartbeat is sent last, so it also stops when the database
  cannot be read or the events cannot be sent: `glr-prod-server-silent` means "look at the log above", not always
  "the server is off".
- A heartbeat does not prove that the backend answers. It proves the server, the database and the internet line work.
  The [uptime check](#server-health-and-the-uptime-check) proves the rest.
- The script uses the `aws` program if it is installed, otherwise `curl`. The server has little memory and `curl` is
  enough, so there is nothing to install.

### Server health and the uptime check

Each alarm below emails the owner when it starts and again when it is over.

| Alarm | Means | Look at |
|---|---|---|
| `glr-prod-memory-low` | Under 150 MB of memory to spare for 15 minutes | `free -m`, `docker stats --no-stream` |
| `glr-prod-disk-filling` | The disk is 85% full or more | `df -h /`, `docker image ls`, `~/glr-backup-local/` |
| `glr-prod-container-down` | A service of the stack has not been running for 10 minutes | `docker compose ps -a`, then that service's log |
| `glr-prod-health-unread` | The server could not read one of these numbers for 15 minutes, so its alarm cannot go off | `tail ~/glr-ship-events.log` names the number |
| `glr-prod-site-unreachable` | Nobody outside the office could reach the portal for 10 minutes | The log of the function, below |

**Server health.** Before anything else, `ship-events.sh` sends these numbers each minute: `MemAvailableMb`,
`SwapUsedMb` (a chart only, no alarm), `DiskUsedPct`, `ContainersDown` and `HealthUnread`. A number it cannot read
is left out, counted in `HealthUnread` and named in `~/glr-ship-events.log`; that never stops the events or the
heartbeat. These alarms stay quiet while nothing at all arrives, because `glr-prod-server-silent` already covers a
server that sends nothing.

- `ContainersDown` counts the services in `docker-compose.yml` that are not running, so a service whose container
  was removed counts too.
- A restart for a release takes about a minute, so it does not set off `glr-prod-container-down`.
- A service that keeps restarting reads as running between two attempts, so this alarm can miss it. The portal is
  down meanwhile, so `glr-prod-site-unreachable` reports it.
- The 150 MB and 85% limits were set on 2 Jan 2027 from a quiet night (about 680 MB to spare, disk 71% full).
  Change them on the alarm in CloudWatch after looking at the charts of a working week.

**Uptime check.** The AWS Lambda function `glr-prod-uptime-check` calls `https://glr-hub.com/api/auth/me` once a
minute, as a browser would, and reports `SiteUp`. It counts as up only when the backend itself answers (401 with an
`X-Correlation-Id` header), so it covers Vercel, Cloudflare, the tunnel, nginx and the backend together. After a
failure it also asks `api.glr-hub.com` and writes one line to its log group, `/aws/lambda/glr-prod-uptime-check`
(kept 7 days):

```
DOWN: the website answered 503, then 503; the API address answered 401
```

Here the API address still answers, so the fault is in Vercel or its `/api` rewrite, not on the server.

- The alarm also goes off when the function itself stops reporting.
- Each call leaves one anonymous session in `hr.spring_session`, gone after 30 minutes, and counts as one
  `(unmatched)` request a minute in the [speed report](#speed-report).
- The source is [`ops/aws/uptime-check/handler.py`](../aws/uptime-check/handler.py). To change it: AWS console →
  Lambda → `glr-prod-uptime-check` → paste the file into the editor → Deploy. Its addresses are in the function's
  environment variables, and its time limit is 60 seconds (the file says why). The schedule is the EventBridge rule
  `glr-prod-uptime-every-minute`.

## Restoring from a backup

⚠ This replaces the live database. Everything written after the backup is lost.

```bash
cd ~/glr/ops/onprem
f=/mnt/glr-backup/glr-<timestamp>.dump
docker compose stop backend
docker compose exec -T db dropdb -U postgres hris
docker compose exec -T db createdb -U postgres hris
docker compose exec -T db pg_restore -U postgres -d hris --no-owner --no-privileges --exit-on-error --single-transaction < "$f"
docker run --rm -v onprem_uploads:/u -v /mnt/glr-backup:/b:ro alpine:3.20 \
  sh -c 'cd /u && tar xzf /b/glr-uploads-<timestamp>.tgz'
docker compose start backend
```

`--single-transaction` means any error leaves the database empty rather than half-restored. A
`schema … already exists` error means you restored into a database that was not empty.

### From the S3 copy

The server's own key cannot read the bucket, so download both files on your PC: AWS console → S3 → the
backup bucket → `nightly/YYYY/MM/` → `glr-<timestamp>.dump.gpg` and `glr-uploads-<timestamp>.tgz.gpg`. Then:

```bash
ssh glradmin@glr-erp-prod 'mkdir -p -m 700 ~/restore'                     # on your PC
scp glr-*.gpg glradmin@glr-erp-prod:restore/                              # on your PC
cd ~/restore                                                              # from here on, on the server
for g in *.gpg; do gpg --pinentry-mode loopback --output "${g%.gpg}" --decrypt "$g"; done   # asks for the passphrase
```

Follow the steps above with `/home/glradmin/restore` in place of `/mnt/glr-backup`. Afterwards
`rm -r ~/restore` and delete the downloads: the decrypted files hold payroll and ID numbers.

## Point-in-time recovery

A nightly dump can only bring back 02:30. This brings the database back to any minute of about the last
7 days: after a wrong mass edit at 14:32, to 14:31; after a lost server, to within 10 minutes of the end.

- **How it works.** Postgres writes every change to WAL files. It copies each finished one (16 MB, at least one
  every 10 minutes) to `/wal-archive` in the db container. `ship-wal.sh` runs every minute, encrypts each file
  with the backup passphrase, uploads it to `wal/` and only then deletes it from the server. Each night
  `backup.sh` adds a base backup to `base/`. A recovery is one base backup plus the WAL files after it.
- **What it does not bring back:** uploaded files (attachments). They stay as they are now; the nightly
  `glr-uploads-*.tgz` is their only backup.
- The nightly dump stays the simple way back and is kept longer. Use it when last night's state is good enough.

**Setting it up (once).** The archive settings are in `docker-compose.yml`, so the database container must be
recreated to read them. That stops the portal for about a minute, so do it after 18:00:

```bash
./backup.sh                                          # fresh backup first, always
docker compose up -d --wait db                       # recreates the database container, data stays
docker compose up -d                                 # the backend comes back
docker compose exec -T db psql -U postgres -d hris -Atc 'SHOW archive_mode'     # on
```

Then add the cron line (`crontab -e`), and run `./backup.sh` once more for the first base backup:

```
* * * * * flock -n /tmp/glr-ship-wal.lock timeout 10m /home/glradmin/glr/ops/onprem/ship-wal.sh >> /home/glradmin/glr-ship-wal.log 2>&1
```

**Checking it.** `tail ~/glr-ship-wal.log` has a line for each run that sent files and each failure. The alarm
`glr-prod-wal-behind` emails the owner when files have waited for 30 minutes (`WalBehind`), or when the script
stops reporting.

⚠ **WAL files that cannot be uploaded wait on the server's disk**, about 2 GB a day, in `/wal-archive`. So act
on `glr-prod-wal-behind`. The disk cannot fill up from this: once 300 files wait (about 5 GB, two days of failed
uploads) Postgres stops copying new ones there until the folder empties. Each file skipped that way is a gap, and
a recovery cannot go past a gap: the minutes after it are reachable again only from the next nightly base
backup on. A stack with no bucket in `.env` copies nothing at all, so a test copy of this stack never collects
WAL files.

If a recovery script stopped half way and the database came back later on its own, clear what it left:

```bash
docker compose exec -T db psql -U postgres -d hris -c 'ALTER SYSTEM RESET restore_command' -c 'ALTER SYSTEM RESET recovery_target_timeline' -c 'ALTER SYSTEM RESET recovery_target_time' -c 'ALTER SYSTEM RESET recovery_target_action' -c 'SELECT pg_reload_conf()'
docker compose exec db sh -c 'rm -rf "$PGDATA/glr-restore-wal"'
```

### Going back to a chosen minute

⚠ This replaces the live database. Everything written after that minute is lost.

1. On your PC, AWS console → S3 → the backup bucket. From `base/` download the newest `glr-base-*.tar.gz.gpg`
   made **before** the minute you want. From `wal/` download every file made after that base backup (sort by
   date; taking too many is harmless).
2. Put them all in one folder on the server, still encrypted:
   ```bash
   ssh glradmin@glr-erp-prod 'mkdir -p -m 700 ~/restore'                  # on your PC
   scp *.gpg glradmin@glr-erp-prod:restore/                               # on your PC
   ```
3. On the server, a fresh dump first, so even this can be undone. Then the recovery:
   ```bash
   cd ~/glr/ops/onprem
   ./backup.sh
   ./pitr-restore.sh ~/restore "2027-01-05 14:31"      # Bangkok time; leave the time out for the newest state
   ```
   It stops the backend, replaces the database, replays up to that minute and leaves the backend stopped.
   WAL files still on the server that had not reached S3 are replayed too, so the last minutes are not lost.
   A time that is not real, or earlier than the base backup, is refused before anything is touched.
4. Look at the data (`docker compose exec db psql -U postgres -d hris`). If the minute was wrong, run step 3
   again with another one. When it is right:
   ```bash
   docker compose start backend
   ./backup.sh                 # a base backup on the new history
   rm -r ~/restore
   ```

If the script says the WAL files end before your minute, the last files had not been uploaded yet or were not
downloaded: fetch the later ones, or pick an earlier minute. The drill that proves all of this on a real Postgres
is `bash test_pitr_drill.sh`; CI runs it (Ops CI) whenever `ops/` changes. Never run it on the server.

## If the server is lost: running in AWS

For when the Dell or the VM cannot come back soon enough. The stack runs on a rented machine in AWS from the
S3 copies until the office server is repaired. Nothing is rented until that day. It costs about 50 baht a day
while it runs, so it passes the 300 baht monthly cap within a week.

⚠ **Never let both servers run the stack at once.** Cloudflare sends visitors to whichever machine runs the
tunnel; with two they are split between two databases, and both send emails and run jobs. ⚠ While it runs,
the whole database is in AWS unencrypted (on an encrypted disk, with no port open to the internet).

What must exist outside the office, and does: the nightly files in S3 (with `.env` and `private/` inside
`glr-settings-*.tgz`), the backend image in `images/`, the passphrase with the owner, and this repository.

1. **Make sure the old stack is stopped.** If the VM still answers: `docker compose down`. If nobody can reach
   it, switch the Dell off or unplug its network cable before step 7.
2. **Rent the machine.** AWS console → EC2 → Launch instance, region Singapore:
   - Ubuntu 24.04 (x86), type `t3.medium`, 60 GB gp3 disk with encryption on.
   - No key pair. A new security group with **no inbound rules**.
   - Advanced details → IAM instance profile `glr-dr-server`. It lets the machine read the backup bucket and
     lets you open a terminal on it from the console.
3. **Open a terminal:** EC2 → the instance → Connect → Session Manager. Then:
   ```bash
   sudo -iu ubuntu
   sudo apt-get update && sudo apt-get install -y docker.io docker-compose-v2 gnupg
   sudo snap install aws-cli --classic
   sudo usermod -aG docker ubuntu && newgrp docker
   git clone --depth 1 -b main https://github.com/waritctd/GL-R-ERP.git ~/glr
   ```
4. **Fetch the newest files.** The bucket's name ends in the AWS account number:
   ```bash
   b=s3://$(aws s3 ls | awk '/glr-prod-backup/ {print $3}')
   mkdir -m 700 ~/restore && cd ~/restore
   aws s3 ls $b/nightly/ --recursive | sort | tail -4               # the last run: dump, uploads, settings
   aws s3 cp $b/nightly/YYYY/MM/ . --recursive --exclude '*' --include '*<timestamp>*'
   for g in *.gpg; do gpg --pinentry-mode loopback --output "${g%.gpg}" --decrypt "$g"; done   # asks for the passphrase
   tar xzf glr-settings-*.tgz -C ~/glr/ops/onprem && chmod 600 ~/glr/ops/onprem/.env
   ```
5. **Load the backend image** named by `GLR_IMAGE_TAG` in the `.env` you just unpacked:
   ```bash
   grep GLR_IMAGE_TAG ~/glr/ops/onprem/.env
   aws s3 cp $b/images/glr-hr-backend-<tag>.tar.gz - | gunzip | docker load
   ```
6. **Restore the data.** Follow [Restoring from a backup](#restoring-from-a-backup) from
   `docker compose up -d --wait db` on, with `/home/ubuntu/restore` in place of `/mnt/glr-backup`. That gives
   last night's state. To get the last minutes before the loss as well, also download the newest file of
   `$b/base/` and all of `$b/wal/` into one folder and run `./pitr-restore.sh` on it
   ([Going back to a chosen minute](#going-back-to-a-chosen-minute)); the attachments still come from the
   nightly `glr-uploads-*.tgz`.
7. **Start it:** `docker compose up -d`, then the two checks at the end of
   [step 4 of a release](#4-deploy-the-backend-on-the-server). The tunnel token is in `.env`, so
   `api.glr-hub.com` now reaches this machine; nothing changes in Cloudflare or Vercel.
8. **Keep it backed up.** Install the three cron lines (`backup.sh` with `env BACKUP_DIR=` in front,
   `ship-events.sh`, `ship-wal.sh`) with `/home/ubuntu` in place of `/home/glradmin`. Then
   `rm -r ~/restore`.
9. **Fingerprint punches stop** if the Windows host is down too: the attendance agent runs there. Import them
   afterwards with the scripts in `agents/attendance/`.

**Going back to the office server** when it is repaired, after 18:00: on the AWS machine
`docker compose stop backend tunnel` and `./backup.sh`; rebuild or restore the office server from that backup
([Rebuilding the server from scratch](#rebuilding-the-server-from-scratch)); check it; then on the AWS machine
`docker compose down`, and in the console terminate the instance, which deletes its disk.

This runbook has not been walked end to end yet. Do one drill with the owner present (the passphrase is
needed), without step 7's tunnel: put `TUNNEL_TOKEN=none` in the drill machine's `.env` and
`APP_MAIL_PROVIDER=log`, start only `db` and `backend`, and check `actuator/health`.

## Speed report

Shows what is slow on production: the slowest requests, the slowest queries, and the tables that are
read from start to end most. It holds no names, no record numbers and no values from a query.

```bash
./speed-report.sh              # requests of the last 14 days
./speed-report.sh --days 3     # or of the last 3
```

It prints the report and saves the same text in `~/speed-reports/`. Keep those files on the server,
never in git. The table part compares with the report before it, so run it now and then (monthly, and
before and after a release that should make something faster).

- **Requests** come from `hr.request_timing`, which the backend fills once a minute and keeps for 90
  days. `(unmatched)` is a request refused at sign in, or an address that does not exist.
- **p95** is a ceiling: "under 5 s" means 95% of the calls finished within 5 seconds.
- **Queries** count from the date in the heading. A database crash also starts the count again.
- `./speed-report.sh --reset` saves a report, asks you to type `reset`, then sets the query counters
  back to zero. Do it right after a speed fix goes live, so old numbers do not hide the new ones.

**Turning the query counters on (once).** The setting is already in `docker-compose.yml`, but the
database container must be recreated to read it. That stops the portal for about a minute, so do it
at a quiet hour:

```bash
./backup.sh                                          # fresh backup first, always
docker compose up -d --wait db                       # recreates the database container, data stays
docker compose exec -T db psql -U postgres -d hris -c 'CREATE EXTENSION IF NOT EXISTS pg_stat_statements;'
docker compose ps                                    # all four services up
./speed-report.sh                                    # the query part now has rows
```

A database restored from a backup taken before this needs the `CREATE EXTENSION` line again.

## When something looks wrong

| Symptom | Likely cause | Check / fix |
|---|---|---|
| Site shows the "being migrated" page | `frontend/.env.production` is on `main` | Delete it, merge |
| Login fails; browser console shows 503 on `/api/auth/login` | Vercel's `/api` rewrite points at something that is down | `frontend/vercel.json` must point at `https://api.glr-hub.com` |
| `403 Invalid CORS request` | The page's address is not in `APP_CORS_ALLOWED_ORIGINS` | Fix `.env`, `docker compose up -d backend` |
| Cloudflare error page on `api.glr-hub.com` | Tunnel or a container is down | `docker compose ps`, `docker compose logs tunnel` |
| Backend restarts in a loop | A required setting is missing, or the database is down | `docker compose logs backend` |
| Everyone was logged out | The backend restarted | Expected after any backend restart |
| PDFs show boxes instead of Thai | Image built without the fonts | Rebuild with the script; never build the image another way |
| VM slow, backend killed | Out of memory. The VM shares 16 GB with the attendance system, SQL Server and ESET on the host | `free -h`; raise the VM's minimum memory in Hyper-V |
| `Get-VM` finds no virtual machine | You are not on the Windows host | Run `hostname`; open the host's desktop |

Logs: `docker compose logs -f backend` (or `web`, `tunnel`, `db`). nginx's access log shows each
request's forwarded IPs as `"visitor, vercel"`.

## Attendance agent

The agent that sends fingerprint and face punches runs on the Windows host and reads the API
address from `ATTENDANCE_API_URL`. It must be
`https://api.glr-hub.com/api/attendance/punch` (before the cutover it was the Render address).
After changing it, restart the agent's service and check that the next punch appears in the app.
The import scripts in `agents/attendance/` still default to the Render address; pass
`--api-base-url https://api.glr-hub.com`.

## Rebuilding the server from scratch

1. Ubuntu 24.04 VM with Docker and the compose plugin; `glradmin` in the `docker` group.
2. `git clone --depth 1 -b main https://github.com/waritctd/GL-R-ERP.git ~/glr`
3. `cp ops/onprem/.env.example ops/onprem/.env && chmod 600 ops/onprem/.env` and fill it in.
   `GLR_IMAGE_TAG`, `DB_PASSWORD` and `TUNNEL_TOKEN` are required. Or unpack the newest `glr-settings-*.tgz`
   from S3 there: it holds the lost server's `.env` and `private/`.
4. Get the image onto the server (see [step 3](#3-get-the-image-onto-the-server) above).
5. Mount the backup share and install the three cron lines (see [Backups](#backups),
   [Error alerts (AWS)](#error-alerts-aws) and [Point-in-time recovery](#point-in-time-recovery)).
6. `docker compose up -d --wait db`, restore the latest backup (see
   [Restoring from a backup](#restoring-from-a-backup)), then `docker compose up -d`.

## Cutover record (14 Nov 2026)

- **Maintenance:** the maintenance page went live with PR 1296.
- **Final copy of the data:** Render was suspended, then the final Supabase dump was taken (06:12,
  61 MB). It is kept in `~/cutover/` on the VM and on the backup share.
- **Restore:** the strict restore into the empty `hris` database took 91 s. Row counts for all 162
  tables matched Supabase; the schema was at V208. The backend ran image `v2026-11-12d`.
- **Go-live:** PR 1297 switched the website to `api.glr-hub.com` and removed the maintenance page;
  PR 1298 made the old home page redirect too. Later that morning commit `98b47b0c` put the maintenance page back on `main`;
  it stays until `frontend/.env.production` is deleted (see Website (Vercel)).
- **Rollback:** Render and Supabase were kept untouched. Rolling back now would lose everything
  written on the server since go-live, unless it is dumped here and restored into Supabase first.
- **Clean-up:** delete `~/cutover/` (it holds full personal data) once the cutover is signed off.
