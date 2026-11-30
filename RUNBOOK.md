# Operations Runbook

Deployment, monitoring, retention, and recovery procedures for Gym Agent on Cloudflare Workers + D1.

## 1. Deployment Checklist

1. Run local checks:
   ```sh
   pnpm typecheck
   pnpm test
   ```
2. Apply any pending D1 migrations **before** deploying code that depends on them:
   ```sh
   pnpm db:migrate:remote
   ```
3. Verify required Worker secrets are configured (`pnpm wrangler secret list`):
   - `API_KEY`
   - `TELEGRAM_BOT_TOKEN`
   - `TELEGRAM_WEBHOOK_SECRET`
   - `TELEGRAM_ALLOWED_USER_ID`
   - `OPENROUTER_API_KEY`
   - Optional: `LLM_MODEL` (defaults to `deepseek/deepseek-chat`)
4. Deploy:
   ```sh
   pnpm release
   ```
5. Verify liveness:
   ```sh
   curl -s https://gym-agent.alexanderdev-contact.workers.dev/api/v1/health
   # {"data":{"status":"ok","apiVersion":"v1"}}
   ```

## 2. Monitoring & Structured Logs

Workers Observability is enabled in `wrangler.jsonc`. Live logs can also be streamed with:

```sh
pnpm wrangler tail
```

All log entries are single-line JSON without headers, query strings, secrets, or message text:

| Event | Level | Fields | Meaning |
| --- | --- | --- | --- |
| `http_request` | `info` / `warn` / `error` | `requestId`, `method`, `path`, `status`, `durationMs` | Completed HTTP request (`X-Request-Id` header matches `requestId`) |
| `telegram_webhook_failed` | `error` | `stage` (`extraction` \| `persistence` \| `telegram_reply`), `name`, `detail?` | Telegram ingestion failure; `inbox_messages.status` is marked `failed` |
| `retention_cleanup` | `info` | `deleted` | Daily cron purge count for expired `inbox_messages` |
| `weekly_summary_sent` | `info` | `workouts`, `totalSets` | Weekly Spanish companion summary sent to Telegram |
| `weekly_summary_skipped` | `info` / `warn` | `reason` | Weekly summary skipped (`disabled` or `misconfigured`) |
| `unhandled` | `error` | `name` | Uncaught error converted to `500 internal_error` |

## 3. Error Taxonomy

Every error response uses `{ "error": { "code", "message", "details?" } }`:

| HTTP | Code | Typical Cause |
| --- | --- | --- |
| 400 | `invalid_json` | Malformed JSON body |
| 400 | `validation_error` | Schema validation failed (`details` lists `{ path, message }`) |
| 401 | `unauthorized` | Missing/invalid `X-API-Key` or `X-Telegram-Bot-Api-Secret-Token` |
| 403 | `forbidden` | Telegram sender not matching `TELEGRAM_ALLOWED_USER_ID` |
| 404 | `not_found` | Unknown route or workout ID |
| 405 | `method_not_allowed` | Unsupported HTTP method (e.g. non-GET on `/api/v1/health`) |
| 429 | `rate_limited` | Per-isolate burst limit exceeded (`Retry-After` header included) |
| 500 | `server_misconfigured` | Missing or invalid required Worker secret |
| 500 | `internal_error` | Unexpected D1, OpenRouter, or Telegram API failure |

## 4. Rate Limiting

Lightweight per-isolate fixed-window limits run with zero extra infrastructure:
- Private REST API (`/api/v1/workouts`, `/api/v1/exercises`): **120 requests / 60s** per client IP.
- Telegram webhook (`/telegram/webhook`): **60 requests / 60s** per client IP.
- Health (`/api/v1/health`): unrestricted.

## 5. Scheduled Jobs (Retention & Weekly Summary)

- **Retention cleanup (`0 3 * * *`, daily 03:00 UTC):** deletes `inbox_messages` rows where `expires_at <= now` (7-day retention).
  Manual purge if ever needed:
  ```sh
  pnpm wrangler d1 execute gym-agent --remote --command "DELETE FROM inbox_messages WHERE expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now');"
  ```
- **Weekly companion summary (`0 22 * * 0`, Sunday 6:00 PM UTC-4):** compiles deterministic weekly stats (workouts, sets, muscle groups, previous-week comparison) and sends a brief Spanish summary to `TELEGRAM_ALLOWED_USER_ID`.
  - **Change day/time:** edit the second cron expression in `wrangler.jsonc` (`triggers.crons`) and run `pnpm release` (any cron other than `0 3 * * *` runs the weekly summary).
  - **Pause/resume or change timezone without code edits:** set `WEEKLY_SUMMARY_ENABLED` (`"true"` / `"false"`) and `WEEKLY_SUMMARY_TIMEZONE_OFFSET` (e.g. `"-4"`) in `wrangler.jsonc` or Cloudflare **Settings → Variables and Secrets**.

## 6. Backup & Export Strategy

Export a full SQL snapshot of the remote D1 database (free tier, no extra services):

```sh
pnpm wrangler d1 export gym-agent --remote --output=backup-$(date +%Y-%m-%d).sql
```

On PowerShell:

```powershell
$stamp = Get-Date -Format "yyyy-MM-dd"
pnpm wrangler d1 export gym-agent --remote --output="backup-$stamp.sql"
```

Keep backups outside git (never commit exports containing personal workout history). To restore into a fresh D1 database, run `pnpm wrangler d1 execute <db-name> --remote --file=backup-YYYY-MM-DD.sql`.

## 7. Secret Rotation

- **API key:** `pnpm wrangler secret put API_KEY` (update clients).
- **Telegram webhook secret:** generate a new `[A-Za-z0-9_-]{32,}` token, update `TELEGRAM_WEBHOOK_SECRET` with `pnpm wrangler secret put TELEGRAM_WEBHOOK_SECRET`, then re-run Telegram `setWebhook` with the new `secret_token`.
- **OpenRouter key:** `pnpm wrangler secret put OPENROUTER_API_KEY`.
