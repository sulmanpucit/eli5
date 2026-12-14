# ELI5 Shorts Engine: Setup Guide

This guide takes you from zero accounts to a working real run (a private YouTube upload). It also
starts every slow external approval (TikTok, Meta). Do the steps **in order**. Several of them depend on
earlier ones, and step 4 has an ordering rule that cannot be undone cheaply.

Every command runs from the repo root on your own machine unless a step says otherwise.

| Step | What | Time |
|------|------|------|
| 0 | Pick the final channel name | 5 min |
| 1 | Node 24, pnpm and a first fake run | 10 min |
| 2 | Turso database | 5 min |
| 3 | Secrets file | 5 min |
| 3a | Free stock footage keys (Pexels, Pixabay) | 5 min |
| 4 | Google Cloud and YouTube authorization | 20 min |
| 5 | Real mode and the first private and unlisted uploads | 15 min |
| 6 | TikTok developer app (prep only) | 30 min, then wait for TikTok |
| 6a | Public Terms and Privacy pages | 10 min |
| 7 | Meta app and token test (no app review) | 30 min |
| 8 | Notification bot (prep) | 5 min |
| 9 | Docker | 10 min |
| 10 | Operating switches | reference |
| 11 | GitHub private repo and Actions secrets | 10 min |

---

## Step 0: Pick the final channel name (D-01)

Choose the name **before** creating any account. The same name goes on the Google OAuth consent
screen, the YouTube channel, the TikTok developer app and the Meta app. Renaming later means editing
four consoles and possibly re-review.

1. Check the name is free on YouTube, TikTok, Instagram and Facebook.
2. Write it down. You will set `channel.name` in `config/local.yaml` in step 5 (it ships as
   `ELI5 Channel (placeholder)`).

## Step 1: Node 24, pnpm and a first fake run

The host default Node (18.15) is too old. The repo pins Node 24 in `.nvmrc`.

```bash
nvm install 24 && nvm use
npm i -g pnpm@12.16.1
pnpm install
pnpm eli5 run
```

The first run uses fake adapters only (no keys, no network). It ends with a JSON line whose `outcome`
is `published` (fake) and whose `videoPath` points at a 1080x1920 MP4 under `runs/`.

## Step 2: Turso database

Local runs work with the default `file:./.data/state.db`. **Turso is required for Docker and CI real
runs**: the encrypted YouTube token is written by the host helper in step 4, and the container can only
see it if both use the same hosted database.

```bash
brew install tursodatabase/tap/turso   # or see docs.turso.tech/cli/installation
turso auth signup                      # or: turso auth login
turso db create eli5
turso db show eli5 --url               # -> TURSO_DATABASE_URL
turso db tokens create eli5            # -> TURSO_AUTH_TOKEN
```

Put both values in `.env` (step 3), then apply the schema:

```bash
pnpm eli5 db migrate                   # prints {"migrated":true}
```

## Step 3: Secrets

```bash
cp .env.example .env
openssl rand -base64 32                # paste as TOKEN_ENC_KEY
```

- `TOKEN_ENC_KEY` encrypts the OAuth tokens in the database. **Store a copy in your password manager.**
  If you lose it, the stored tokens cannot be decrypted and you have to re-authorize every platform.
- `ANTHROPIC_API_KEY`: create one at console.anthropic.com → API keys.
- Fill in `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` from step 2.
- `FAL_KEY` (the Chris channel voice, `tts.provider: fal`): sign in at fal.ai, open the dashboard's
  **Keys** page, create a key and paste it into `.env`. Add it to GitHub Secrets later (step 11, it is
  copied with the rest of `.env`). Each video costs about $0.09 of fal credit; top up the account first.
  The pipeline never prints this key.
- `ffmpeg` and `ffprobe` must be installed on the host for real runs (the narration is sped up with
  ffmpeg after synthesis): `brew install ffmpeg` on macOS. The Docker image already has them.
- Leave the rest empty for now. `.env` is gitignored and dockerignored. Never commit it.

## Step 3a: Free stock footage keys (Pexels and Pixabay)

Real-footage cutaways (VID-03) come from Pexels first, then Pixabay. Both keys are free and instant.

1. Create a free Pexels account and request an API key at https://www.pexels.com/api/ . Paste it into
   `.env` as `PEXELS_API_KEY`.
2. Create a free Pixabay account. While logged in, your key is shown at https://pixabay.com/api/docs/
   (section "Parameters", `key`). Paste it into `.env` as `PIXABAY_API_KEY`.
3. Add both as GitHub Actions secrets too (step 11 copies `.env`). The scheduled run uses them once `stock.provider` in `config/actions.yaml` is switched to `real`.
4. Check the search works without downloading anything (free; prints ranked candidates as JSON):

   ```bash
   ELI5_STOCK_PROVIDER=real pnpm eli5 stock search --query "ocean waves" --frame window
   ```

Notes:

- `stock.provider: real` (set in `config/real.example.yaml`) needs **both** keys; a missing one stops
  the run with an error that names the variable. `stock.provider: fake` (the default) needs neither.
- **Pexels** asks you to credit the photographer and Pexels "when possible". The pipeline records the
  author and page of every clip it uses and puts a `Footage: <author> / Pexels (pexels.com)` line in
  the video description.
- **Pixabay** requires search responses to be **cached for 24 hours** and files to be downloaded, not
  hotlinked. The pipeline caches every search (both providers) for 24 h in the database and only
  downloads clips. `safesearch=true` is always sent (Pixabay content showing brands or logos cannot be
  used commercially).
- Limits: Pexels 200 requests/hour, Pixabay 100 requests/minute. A video makes at most a couple of
  searches per provider, so the free tiers are far more than enough.
- The pipeline never prints either key. The Pixabay key travels in the request URL, so request URLs
  are never logged and every error message is redacted (`key=[REDACTED]`).

## Step 4: Google Cloud and YouTube

The order inside this step matters. **Set the consent screen to "In production" before creating any
token.** Refresh tokens issued while the app is in "Testing" expire after 7 days, which would silently
break the daily upload a week later.

1. Go to console.cloud.google.com and create a project (name it after the channel).
2. **APIs & Services → Library**: enable **YouTube Data API v3**.
3. **APIs & Services → OAuth consent screen** (Google Auth Platform):
   - User type: **External**.
   - App name: **the channel name from step 0**. Support email: your email.
   - Data access / scopes: add `https://www.googleapis.com/auth/youtube.upload` and
     `https://www.googleapis.com/auth/youtube.readonly`.
   - Audience: add your Google account as a test user (harmless, and useful if you ever go back).
4. **Audience → Publishing status → Publish app**, so the status reads **"In production"**.
   Google may refuse to publish until **Branding** has an app home page, privacy policy and terms
   links, plus an **authorized domain** for them. Publish the legal pages first (step 6a, e.g. on
   GitHub Pages) and add that domain under Branding → Authorized domains.
   Google shows an "unverified app" notice. That is expected: the app is used only by you (well under
   100 users), so verification is not needed. You click through one warning screen during consent.
5. **Clients → Create client → Application type: Desktop app**. Copy the client id and secret into
   `.env` as `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET`.
6. Create the YouTube channel with the channel name (youtube.com → Create a channel). In
   **YouTube Studio → Settings → Upload defaults → Advanced settings**, set the audience to
   **"No, it's not made for kids"** (D-02). The pipeline also sends `selfDeclaredMadeForKids: false`
   on every upload.
7. Authorize, **on the host only** (never inside Docker or CI, because it needs your browser and a
   127.0.0.1 loopback port):

   ```bash
   pnpm eli5 oauth youtube
   ```

   Sign in with the account that owns the channel, accept the unverified-app warning and allow both
   scopes. The helper prints the channel title and id. **Check that the title is your channel.** The
   refresh token is stored encrypted in the database (Turso, if configured in step 2).

## Step 5: Real mode and the first uploads (D-15)

```bash
cp config/real.example.yaml config/local.yaml
```

Edit `config/local.yaml` and set `channel.name` to the name from step 0. This overlay switches every
adapter to its real provider: Anthropic for the writer and verifier, Chris through fal.ai for the
voice, the YouTube Audio Library music bed, and YouTube for publishing with privacy `private`.
`config/local.yaml` is gitignored.

### Phase 2 real mode

If your `config/local.yaml` predates Phase 2, check it has `tts.provider: fal` with `voice: Chris`
(not `edge`) and `music.provider: library`; compare with `config/real.example.yaml`.

- **FAL_KEY** in `.env` (step 3). Each video costs about $0.09 of fal credit plus a few cents of
  Anthropic (more if a script needs a revision).
- **ffmpeg and ffprobe** on the host (`brew install ffmpeg`), with the `atempo`, `sidechaincompress`
  and `alimiter` filters (any normal build has them). The narration is sped up (`audio.speed.factor`,
  1.06) and the music is ducked and mastered to -14 LUFS after rendering. The Docker image already has
  ffmpeg; `scripts/docker-smoke.sh` checks the three filters.
- **Music folder:** your YouTube Audio Library downloads live in `music/` and are listed in
  `music/manifest.json`. After adding or removing tracks, run `pnpm eli5 music scan` (offline) to
  measure them and update the manifest. These tracks are licensed for YouTube only.
- **Voice speed samples:** `pnpm eli5 voice-sample --input <narration.mp3>` writes labelled sped-up
  versions (offline, no paid call) if you want to re-tune `audio.speed.factor`.
- Run `pnpm eli5 db migrate` once after pulling Phase 2 (it applies the new schema to Turso).

First a private upload (the default):

```bash
pnpm eli5 run
```

Then one deliberate unlisted test:

```bash
ELI5_YOUTUBE_PRIVACY=unlisted pnpm eli5 run
```

For **both** runs, record the `privacyReported` value in the final JSON line (the status YouTube
actually applied, read back after the upload) in `.planning/STATE.md`. Older Google guidance said
uploads from unverified API projects are forced to private. Current docs say they are not, and this
test settles it for your project.

**AI-content disclosure (D-19):** every upload sends `status.containsSyntheticMedia: true` and the
value is logged. If you decide the disclosure does not apply to your content (YouTube targets realistic
synthetic media), set `publisher.youtube.containsSyntheticMedia: false` in `config/local.yaml`.

Want to see what would be published without publishing? Use `pnpm eli5 run --dry-run` (step 10).

## Step 6: TikTok developer app (PREP ONLY, D-17)

The goal in Phase 1 is a configured app plus a working sandbox.
**The Direct Post audit is NOT submitted now.** TikTok's audit requires a demo of its Content Sharing Guidelines UX (creator
nickname, a privacy dropdown with no default, interaction toggles, commercial-content disclosure,
music-usage consent and a preview) and express consent per upload. That UX is built in Phase 6
(SET-03), and the audit is submitted then. Submitting without it would be rejected.

Until the audit passes, an unaudited app can post **only with `privacy_level: SELF_ONLY`** (visible
only to you).

1. Create a developer account at developers.tiktok.com (log in with the channel's TikTok account).
2. **Manage apps → Connect an app**. Fill in the app icon, name (= channel name), description,
   category, and the **Terms of Service URL** and **Privacy Policy URL** from step 6a.
3. Add products: **Login Kit** and **Content Posting API**. In Content Posting API, turn on
   **Direct Post**.
4. Request scopes: `user.info.basic`, `video.publish`, `video.upload`.
5. **Sandbox**: create a sandbox, add your own TikTok account as a **target user**, and note the
   sandbox client key and secret (they go into `.env` when the TikTok publisher lands in Phase 6).
6. Stop here. Do not submit the Direct Post audit.

## Step 6a: Public Terms and Privacy pages

TikTok (and later Meta, to go Live) need public URLs. A private repo on GitHub Free cannot serve
GitHub Pages, so use a separate small **public** repo that holds only these two pages.

1. Copy `docs/legal/terms.md` and `docs/legal/privacy.md`, and replace `{{channel.name}}`, `{{date}}`
   and `{{contact.email}}`.
2. Create a public repo (for example `<you>/<channel>-legal`), add both files, then enable
   **Settings → Pages → Deploy from branch → main / root**.
3. The URLs are `https://<you>.github.io/<channel>-legal/terms` and `.../privacy`. Use them in steps 6
   and 7.

## Step 7: Meta (Instagram + Facebook), NO APP REVIEW (D-18)

App Review is **not required** when the app publishes only to your own professional accounts under
Standard Access. Phase 1 creates the app, connects your accounts and proves a token works.

1. Instagram app: **Settings → Account type and tools → Switch to professional account** (Business or
   Creator), named after the channel.
2. Create (or reuse) a **Facebook Page** with the channel name, and link it to the Instagram account
   (Page settings → Linked accounts).
3. developers.facebook.com → **My Apps → Create app**, type **Business**. Add the use cases
   **Instagram (Instagram API with Instagram Login)** and **Manage everything on your Page** (Pages).
4. **App roles**: make sure your own Facebook account is an Administrator (and add the Instagram
   account as an Instagram tester if the dashboard asks).
5. Token smoke test: open **Tools → Graph API Explorer**, select your app, generate a user token with
   `pages_show_list`, `pages_read_engagement` and `pages_manage_posts`, then run:
   - `GET /me` → returns your name and id.
   - `GET /me/accounts` → lists your Page (with a Page access token).

   Both must succeed. Note the results in `.planning/STATE.md`.
6. Open question, checked in Phase 6: posts made while the app is in Development mode may be visible
   only to people with an app role until the app is switched to **Live**. Going Live needs the privacy
   policy URL (step 6a) and a data-deletion URL.

## Step 8: Telegram alerts (D-13)

The pipeline sends every alert to the console log and, when both Telegram variables are set, to your
phone. With either one unset, alerts stay console-only and nothing fails. (Discord is deferred.)

1. Talk to `@BotFather` → `/newbot` → copy the token as `TELEGRAM_BOT_TOKEN`.
2. Send your bot any message, then open `https://api.telegram.org/bot<token>/getUpdates` and copy
   `message.chat.id` as `TELEGRAM_CHAT_ID`.
3. Put both in `.env` (and later in the Actions secrets, step 11), then check the bot:

   ```bash
   pnpm eli5 notify test                       # expect {"telegram":true,"ok":true} and a phone message
   pnpm eli5 notify test --message "hello"     # same, with your own text
   ```

   `"telegram":false` means a variable is missing; `"ok":false` (exit 1) shows Telegram's `status` and
   `description` (for example a wrong chat id, or you never messaged the bot). The token is never
   printed or logged.

What you will receive (about 2-4 messages a day):

- **Published / scheduled**: the video link, and "Goes live: <time>" for a scheduled video.
- **Failure**: the stage that failed and, inside GitHub Actions, a `Run:` link to the workflow run.
- **Needs attention**: a job the pipeline stopped retrying and that needs you.
- **Ramp change**: the daily video count went up or down.
- **Token failure**: the YouTube refresh token stopped working (re-run `pnpm eli5 oauth youtube`).
- **Heartbeat**: a daily "still alive" note.

## Step 9: Docker

The same image runs locally, in GitHub Actions and on a VPS. Its default command is `pnpm eli5 run`.

```bash
docker build -t eli5:dev .
bash scripts/docker-smoke.sh               # fake run in the container -> DOCKER SMOKE OK
bash scripts/docker-smoke.sh --fresh       # same, after dropping old job/DB volumes
ENV_FILE=.env bash scripts/docker-smoke.sh # real run in the container -> DOCKER REAL OK
```

How the real run works:

- `config/local.yaml` is **excluded from the image** (`.dockerignore`, together with `.env`). In real
  mode the script copies it into the named volume `eli5-smoke-config`, mounts that read-only at
  `/app/config-local` and sets `ELI5_CONFIG_FILE=/app/config-local/local.yaml`, so the container loads
  the same overlay as the host.
- Secrets reach the container only through `--env-file .env` at runtime.
- **Turso is required** (`TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` in `.env`), so the container sees
  the token you authorized on the host in step 4.
- The script **refuses to report success** if the upload `remoteId` starts with `fake_` or if the
  startup log shows a `fake` provider for llm, tts or publisher.youtube.

Alternative without a config file: put the provider switches in the env file instead:

```bash
ELI5_LLM_PROVIDER=anthropic
ELI5_TTS_PROVIDER=fal
ELI5_MUSIC_PROVIDER=library
ELI5_YOUTUBE_PROVIDER=youtube
ELI5_TOPICS_PROVIDER=seed-file
```

**Volumes:** Docker Desktop refuses bind mounts of `/Applications/MAMP/htdocs` ("mounts denied").
The smoke script uses **named volumes only** (`eli5-smoke-runs`, `eli5-smoke-data`,
`eli5-smoke-config`) and `docker cp` to copy the MP4 out to `.smoke/`. To use bind mounts anyway, add
`/Applications/MAMP/htdocs` under Docker Desktop → Settings → Resources → File Sharing.

CI parity check (GitHub runners are amd64; slow under emulation on Apple Silicon):

```bash
PLATFORM=linux/amd64 bash scripts/docker-smoke.sh --fresh
```

## Step 10: Operating switches

| Switch | Effect |
|--------|--------|
| `ELI5_DRY_RUN=1` or `pnpm eli5 run --dry-run` | Renders everything, never publishes (outcome `dry_run_complete`). |
| `ELI5_KILL_SWITCH=1` | Blocks every publisher call. Any value other than empty, `0` or `false` counts as ON (it fails closed). In GitHub Actions it is the Actions variable of the same name: `gh variable set ELI5_KILL_SWITCH --body 1` (step 11). |
| `pnpm eli5 run --job <id>` | Resumes a specific job. Completed stages are reused, so nothing is paid for twice. |
| `pnpm eli5 run --topic "Why do cats purr?"` | Uses this question instead of the next seed. |

## Step 11: GitHub private repo and Actions secrets (SET-01)

Keep the repo **private**: the prompts and config are the product. A private repo on GitHub Free gets
2,000 free Actions minutes per month (enough for about 2 videos per day; verified in Phase 4).

```bash
gh auth login
gh repo create <channel-name> --private --source . --push
```

Then mirror the secrets from `.env` into **Actions secrets**, using the same names as `.env.example`:

```bash
gh secret set --env-file <(grep -E '^[A-Z0-9_]+=.+' .env)
```

This sets every **non-empty** variable from `.env` (the `grep` drops the blank placeholders; plain
`gh secret set --env-file .env` also works if every line has a value). If you prefer to add them one at a time
(it prompts for the value, so nothing ends up in your shell history):

```bash
gh secret set ANTHROPIC_API_KEY
gh secret set FAL_KEY                  # the channel voice (ElevenLabs Chris via fal.ai)
gh secret set TOKEN_ENC_KEY
gh secret set GOOGLE_OAUTH_CLIENT_ID
gh secret set GOOGLE_OAUTH_CLIENT_SECRET
gh secret set TURSO_DATABASE_URL
gh secret set TURSO_AUTH_TOKEN
gh secret set TELEGRAM_BOT_TOKEN
gh secret set TELEGRAM_CHAT_ID
gh secret set PEXELS_API_KEY           # optional: only once cutaways are switched on (stock: real)
gh secret set PIXABAY_API_KEY          # optional: same
```

Check with:

```bash
gh secret list                     # shows names and dates only, never values
```

Never commit `.env`.

### Phase 4: the scheduled publish workflow

`.github/workflows/publish.yml` publishes on its own once it is on `main` (scheduled workflows only run
from the default branch). It runs the same Docker image as `scripts/docker-smoke.sh`, with
`ELI5_CONFIG_FILE=config/actions.yaml` (committed, no credentials: Anthropic, fal Chris, YouTube private
only, cutaways off, automatic re-upload off). Secrets reach the container by name only (`-e NAME`); no
env file is ever written on the runner.

**Operating switches are Actions variables, not secrets** (flip them without a commit; the workflow
always sets each one, with the safe default when the variable is missing):

```bash
gh secret delete ELI5_KILL_SWITCH                          # if you set it as a secret in Phase 1
gh variable set ELI5_KILL_SWITCH --body 0                  # 1 = stop every publisher call (fails closed)
gh variable set ELI5_YOUTUBE_PRIVACY --body private        # D-12: private by default
gh variable set ELI5_RECONCILE_AUTO_REUPLOAD --body 0      # D-01/D-05: 0 until the lookup is verified (plan 04-11)
gh variable list
```

Keep `ELI5_YOUTUBE_PRIVACY` at `private` until you have watched several scheduled private runs, then
set it to `public` by hand (D-12). With `public`, slot runs upload privately with a `publishAt` at the
slot's go-live time. Set `ELI5_RECONCILE_AUTO_REUPLOAD` to `1` only after plan 04-11 confirms that a
private upload is visible to the platform lookup.

**Schedule (UTC, off the hour because GitHub delays and drops runs at :00):**

| Cron | What it does |
|------|--------------|
| `17 12 * * *` | Slot 0 run: renders and uploads the video that goes live at 14:00 |
| `17 15 * * *` | Slot 0 catch-up: retries only if slot 0 has nothing scheduled or published (D-11) |
| `17 20 * * *` | Slot 1 run: the 22:00 video (only once the ramp reaches 2 videos/day, D-09) |
| `17 23 * * *` | Slot 1 catch-up |

Each run starts with a cheap `plan` job (no Docker) that runs `pnpm eli5 slot plan --json`. Only when it
says `run` does the `publish` job build the image and run `publish --slot auto`. Inactive slots, filled
slots and the kill switch cost about a minute. Runs never overlap (concurrency group `pipeline`, queued,
never cancelled).

**Manual run** (today's slot 0 now; `-f slot=auto` serves whatever slot this time of day serves):

```bash
gh workflow run publish.yml -f slot=0
gh run watch                                   # pick the run
```

**Reading a run:** the run page's summary shows the slot plan JSON and the publish summary
(`action`, `reason`, `slot`, `rampLevel` and the run's `outcome`, `jobId` and upload ids). Telegram gets
every success and failure. Every publish job keeps the final video, cover and props for 14 days as the
artifact `video-<jobId>`, even when the run failed or timed out:

```bash
gh run download <run-id> -n video-<jobId> -D ./video-<jobId>
```

### Retry a failed upload (D-16, OPS-05)

When an upload fails or its outcome is unknown, the rendered video is never thrown away and never
re-rendered. Find the job id in the Telegram alert, or with `pnpm eli5 log` (each entry shows
`job <id>`), then:

```bash
gh workflow run retry-upload.yml -f job_id=<id>
gh run watch                                   # pick the run
```

`retry-upload.yml` looks up which publish run kept the video (`jobs.artifactRunId`), downloads the
14-day artifact `video-<jobId>`, checks that its sha256 matches the one logged before the first upload,
and runs `upload retry` in the pipeline image. That uses the same check-first path as a scheduled run:
YouTube is searched for the job's video first, a video already there is only recorded (never posted
twice), and the title, description and tags come from the per-video log. It shares the `pipeline`
concurrency group, so it waits for a running publish to finish. Only `upload_pending`, `failed` and
`needs_attention` jobs are retried; after 14 days the artifact is gone and the retry fails with a clear
message (publish the video by hand or `pnpm eli5 job abandon <id>`).

On your own machine, with the video file at hand: `pnpm eli5 upload retry --job <id> --video <mp4>
[--cover <jpg>]`. `pnpm eli5 upload pending --json` lists what the scheduled runs will finish next.

**Scheduled runs do this automatically:** each publish run first finishes the pending uploads of the
last 48 hours (`reconcile.lookbackHours`), once each, before rendering anything new. A pending video
that is uploaded fresh fills the slot being served (no second video is made for that slot); one found
already live just updates the slot it was made for. A pending upload older than 48 hours moves to
`needs_attention` with one Telegram alert. If an artifact cannot be downloaded, the job is still checked
on YouTube, but a needed re-upload ends `needs_attention` ("artifact missing") instead of re-rendering.

**Minutes budget:** a private repo gets 2,000 free minutes a month. Estimate: two slot runs of about
15 min (image build from cache plus the pipeline), two no-op catch-ups and the later heartbeat/backup
jobs come to roughly 50 min/day, about **1,500 of 2,000 minutes/month**. Check
`gh api /users/<you>/settings/billing/actions` (or Settings, Billing) after the first week.

### Heartbeat (D-15, OPS-04)

`heartbeat.yml` runs `pnpm eli5 heartbeat` every 6 hours at :47 UTC, with only the Turso and Telegram
secrets. It sends one of two Telegram warnings (both in one message when both hold):

- **"Nothing published or scheduled for N h"**: no upload reached `posted` (a scheduled video counts) in
  the last `heartbeat.silenceHours` (24) while publishing is on (ramp level 1 or more and the kill switch
  off). Check the latest publish run and `pnpm eli5 log`.
- **"No pipeline run since ..."**: no plan, publish or catch-up run was recorded for
  `heartbeat.maxRunGapHours` (14). The schedule stopped firing. GitHub disables scheduled workflows after
  60 days without repository activity, so check that `publish.yml` is still enabled (Actions tab, or
  `gh workflow enable publish.yml`).

A repeat warning is sent at most once every `heartbeat.throttleHours` (6). If the state DB lacks the
Phase 4 tables, the heartbeat says so (run `pnpm eli5 db migrate`). **Accepted limit:** if GitHub Actions
itself is down, the heartbeat cannot run either, so a total Actions outage is not detected (D-15; no
external dead-man switch by choice).

### Daily token check (D-17, OPS-07)

`token-health.yml` runs `pnpm eli5 token check` every day at 10:23 UTC, about two hours before the first
slot run. It forces a refresh of the stored YouTube grant and calls `channels.list` (1 quota unit). A
rotated token is saved encrypted as usual. Success is silent. Any failure (grant revoked or lapsed, no
stored token, missing or different `TOKEN_ENC_KEY`) sends a Telegram error that includes the fix, and the
run shows red: re-run `pnpm eli5 oauth youtube` on the host before the slot run. Run it by hand with
`gh workflow run token-health.yml`.

### Backups and restore (D-18, OPS-08)

`backup.yml` runs every night at 03:37 UTC. `pnpm eli5 db dump` writes a gzip SQL dump of the whole state
DB (every table's schema and rows, including `__drizzle_migrations`) and keeps it as the private artifact
`db-backup-<run id>` for **30 days**. The dump holds OAuth tokens only as AES-GCM ciphertext, which is
useless without `TOKEN_ENC_KEY` (that secret is not given to the backup job). The artifact is visible
only to people with access to this private repo.

Find and download a backup:

```bash
gh run list -w backup.yml                        # pick a successful run id
gh run download <id> -n db-backup-<id>           # writes state-<date>.sql.gz
gunzip state-<date>.sql.gz                       # -> state-<date>.sql
```

Restore into a new Turso database, then point the secrets at it:

```bash
turso db create eli5-restore --from-dump state-<date>.sql
turso db show eli5-restore --url                 # new TURSO_DATABASE_URL
turso db tokens create eli5-restore              # new TURSO_AUTH_TOKEN
gh secret set TURSO_DATABASE_URL                 # paste the new values (and update .env on the host)
gh secret set TURSO_AUTH_TOKEN
```

Or inspect it locally with sqlite3 (no Turso needed):

```bash
sqlite3 restore.db < state-<date>.sql
DATABASE_URL=file:restore.db pnpm eli5 db status   # pending: [] means the schema is current
```

Pause publishing (`gh variable set ELI5_KILL_SWITCH --body 1`) before switching databases, and turn it
back on once `pnpm eli5 db status` and `pnpm eli5 log` look right against the restored DB. To take a
backup by hand: `gh workflow run backup.yml`, or locally `pnpm eli5 db dump --out backup/state.sql.gz`.

---

## Troubleshooting

| Symptom | Fix |
|---------|-----|
| `ReauthRequiredError` | The Google grant was revoked or expired. Re-run `pnpm eli5 oauth youtube` on the host. If it keeps happening weekly, the consent screen is still in "Testing" (step 4.4). |
| `MissingRefreshTokenError` | Google did not return a refresh token because an earlier grant exists. Remove the app at myaccount.google.com/permissions, then re-run the helper. |
| `ConfigError: ... is not set` | The named variable is missing from `.env` (or from `--env-file`/Actions secrets). |
| `ConfigError: ELI5_CONFIG_FILE points at a file that does not exist` | Fix the path, or unset the variable to fall back to `config/local.yaml`. |
| fal.ai voice fails (`TtsError`) | Check `FAL_KEY` and the fal credit balance. By design (D-03) the slot is skipped with an alert and no other voice is used for a published video. |
| Edge TTS fails (dev voice only) | The unofficial endpoint changed or is blocked ("Stream closed before the synthesis completed" seen 2026-12). It is not used in real mode; use `ELI5_TTS_PROVIDER=fake` for local experiments. |
| Exit code 2 | Every topic tried in this run failed fact-check. The rejected topics are stored and skipped next time; the next run picks new ones. |
| Docker "mounts denied" | Use the named volumes in `scripts/docker-smoke.sh`, or add the path to Docker Desktop File Sharing (step 9). |
| Docker real run says a fake provider is active | `config/local.yaml` is missing or still fake, or the env file sets an `ELI5_*_PROVIDER=fake` override. |
