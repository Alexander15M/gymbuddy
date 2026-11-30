# Gym Agent

Standalone microservice that turns natural-language gym messages (via Telegram) into structured workout records, exposed through a REST API.

Stack: TypeScript, Cloudflare Workers, Hono, D1, Vitest.

Status: **Complete (Stages 0–7)** — REST API, Telegram webhook ingestion, OpenRouter LLM extraction, conversational workout management, deterministic SQL historical queries, and operational hardening. Stage status and decisions: [ROADMAP.md](./ROADMAP.md).

## Requirements

- Node.js 22 LTS (`.nvmrc`)
- pnpm 10
- A free Cloudflare account (only needed to deploy)

## Commands

| Command | Purpose |
| --- | --- |
| `pnpm install` | Install dependencies |
| `pnpm dev` | Run the Worker locally at http://localhost:8787 |
| `pnpm test` | Run tests inside the Workers runtime (workerd) |
| `pnpm test:watch` | Tests in watch mode |
| `pnpm typecheck` | Strict type check of `src/` and `test/` |
| `pnpm types` | Regenerate `worker-configuration.d.ts` after editing `wrangler.jsonc` |
| `pnpm db:migrate:local` | Apply pending migrations to the local D1 database |
| `pnpm db:migrate:remote` | Apply pending migrations to the deployed D1 database |
| `pnpm release` | Deploy to Cloudflare (not `pnpm deploy`, which is a built-in pnpm command) |

## Deploy and verify

```sh
pnpm wrangler login      # one-time browser login
pnpm release
curl https://gym-agent.<your-subdomain>.workers.dev/api/v1/health
# {"data":{"status":"ok","apiVersion":"v1"}}
```

## Database

D1 database `gym-agent`, bound as `DB`. Schema lives in `migrations/` as plain SQL and is applied in filename order. To change the schema, add a new `000N_*.sql` file; never edit an applied migration.

- IDs are application-generated UUIDs (`TEXT`). A workout and all of its children are written in one atomic `db.batch()`, so children can reference IDs the app already knows.
- Timestamps are ISO-8601 UTC strings (`created_at`, `updated_at`, `expires_at`).
- `weight_unit` is `kg`, `lb`, or `NULL` when unknown. `weight` is `REAL`, `reps` is `INTEGER`, and both allow `NULL` because the extractor must never invent values.
- `exercises.canonical_name` is unique, case-insensitively.
- Deleting a workout cascades to `workout_exercises` and `workout_sets`; `exercises` are shared and kept.
- `inbox_messages.telegram_update_id` is unique, which gives webhook idempotency. `expires_at` is set to 7 days after ingestion for retention cleanup.

```sh
pnpm db:migrate:local    # local dev database under .wrangler/
pnpm db:migrate:remote   # deployed database
```

## API

### Authentication

Every route except `/api/v1/health` requires the header `X-API-Key: <API_KEY>`. Missing or wrong keys return `401 unauthorized`. If the server has no `API_KEY` configured, private routes return `500 server_misconfigured`.

### Response envelope

Success: `{ "data": ... }`. Errors: `{ "error": { "code", "message", "details?" } }`, where `details` is an optional list of `{ "path", "message" }`.

Error codes: `validation_error` (400), `invalid_json` (400), `unauthorized` (401), `forbidden` (403), `not_found` (404), `method_not_allowed` (405), `rate_limited` (429), `server_misconfigured` (500), `internal_error` (500). Every response includes an `X-Request-Id` header.

### Endpoints

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/health` | no | Liveness probe |
| GET | `/api/v1/workouts` | yes | List workouts (paginated, filterable) |
| POST | `/api/v1/workouts` | yes | Create a workout |
| GET | `/api/v1/workouts/:id` | yes | Fetch one workout |
| PATCH | `/api/v1/workouts/:id` | yes | Update workout fields |
| DELETE | `/api/v1/workouts/:id` | yes | Delete a workout |
| GET | `/api/v1/exercises` | yes | List exercises (paginated, searchable) |
| POST | `/telegram/webhook` | webhook secret | Telegram Bot API webhook ingestion |

### `GET /api/v1/health`

`200 OK`
```json
{ "data": { "status": "ok", "apiVersion": "v1" } }
```

Other methods return `405` with an `Allow: GET` header. Unknown paths return `404 not_found`.

### Workout object

```json
{
  "data": {
    "id": "6f1c...",
    "workoutDate": "2026-11-20",
    "workoutType": "push",
    "notes": "felt strong",
    "source": "api",
    "createdAt": "2026-11-20T18:04:00.000Z",
    "updatedAt": "2026-11-20T18:04:00.000Z",
    "exercises": [
      {
        "id": "a2b3...",
        "exerciseId": "d4e5...",
        "canonicalName": "Bench Press",
        "muscleGroup": "chest",
        "equipment": "barbell",
        "position": 0,
        "sets": [
          { "id": "f6a7...", "setNumber": 1, "reps": 10, "weight": 40, "weightUnit": "kg", "notes": null }
        ]
      }
    ]
  }
}
```

`source` is set by the server (`api` here, `telegram` later) and is not accepted from clients. `weight`, `reps`, and `weightUnit` are `null` when unknown; the server never invents values.

### `POST /api/v1/workouts`

Body (unknown fields rejected):

```json
{
  "workoutDate": "2026-11-20",
  "workoutType": "push",
  "notes": "optional, nullable",
  "exercises": [
    {
      "name": "Bench Press",
      "muscleGroup": "chest",
      "equipment": "barbell",
      "sets": [
        { "reps": 10, "weight": 40, "weightUnit": "kg", "notes": null }
      ]
    }
  ]
}
```

- `workoutDate`: `YYYY-MM-DD`, required.
- `workoutType`: non-empty string, required.
- `exercises`: 0–50 items; `sets`: 0–100 per exercise.
- `weightUnit`: `kg` or `lb`; if set, `weight` is required.
- New exercise names are created automatically. Names match existing exercises case-insensitively.
- Sets are stored in the order given; set numbers are assigned 1..n. Heterogeneous sets are preserved.

`201 Created` with the workout object.

### `GET /api/v1/workouts`

Query parameters (all optional):

| Param | Type | Notes |
| --- | --- | --- |
| `limit` | integer | 1–100, default 20 |
| `offset` | integer | ≥ 0, default 0 |
| `from` | `YYYY-MM-DD` | `workout_date >= from` |
| `to` | `YYYY-MM-DD` | `workout_date <= to` |
| `type` | string | exact `workoutType` match |

```json
{ "data": { "items": [], "total": 0, "limit": 20, "offset": 0 } }
```

Sorted by `workout_date` descending. `from` after `to` returns `400`.

### `PATCH /api/v1/workouts/:id`

Body: any subset of `workoutDate`, `workoutType`, `notes` (nullable). At least one field is required; unknown fields are rejected. Sets and exercises cannot be edited here yet. Returns the updated workout.

### `DELETE /api/v1/workouts/:id`

`200 OK` → `{ "data": { "id": "...", "deleted": true } }`. Cascades to the workout's exercises and sets; shared `exercises` rows are kept.

### `GET /api/v1/exercises`

Query parameters: `limit` (1–100, default 20), `offset` (≥ 0), `search` (substring, case-insensitive).

```json
{
  "data": {
    "items": [
      {
        "id": "d4e5...",
        "canonicalName": "Bench Press",
        "muscleGroup": "chest",
        "equipment": "barbell",
        "createdAt": "2026-11-20T18:04:00.000Z"
      }
    ],
    "total": 1,
    "limit": 20,
    "offset": 0
  }
}
```

### Example calls

```sh
curl -s https://<worker>/api/v1/health
curl -s -H "X-API-Key: $API_KEY" "https://<worker>/api/v1/workouts?limit=5"
curl -s -X POST -H "X-API-Key: $API_KEY" -H "Content-Type: application/json" \
  -d '{"workoutDate":"2026-11-20","workoutType":"push","exercises":[{"name":"Bench Press","sets":[{"reps":10,"weight":40,"weightUnit":"kg"}]}]}' \
  https://<worker>/api/v1/workouts
```

## Telegram webhook

`POST /telegram/webhook` ingests updates from Telegram:

- Verifies `X-Telegram-Bot-Api-Secret-Token` against `TELEGRAM_WEBHOOK_SECRET` using constant-time comparison (`401 unauthorized` on mismatch, `500 server_misconfigured` if Telegram settings are missing).
- Enforces `TELEGRAM_ALLOWED_USER_ID` (`403 forbidden` for unauthorized or missing senders, without persisting or replying).
- Inserts into `inbox_messages` (`status: "processing"`, 7-day `expires_at`) before replying. Duplicate `telegram_update_id` values return `200 OK` with `{ "data": { "status": "duplicate" } }` and do not re-reply.
- Replies via Telegram Bot API only after persistence succeeds: text messages are parsed by the OpenRouter LLM extractor to create (`saved`), append/correct (`updated`), delete (`deleted`), or query (`answered` via deterministic SQL) workouts, or request clarification (`clarification_needed` / `ignored_non_workout`). Reply to a specific bot confirmation or user message to target that workout; standalone new workouts are never merged by date alone. Non-text messages receive a text-only prompt (`unsupported`), and non-message updates from the allowed user return `ignored`.

Register the webhook with Telegram:

```sh
curl -X POST "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://<worker>/telegram/webhook","secret_token":"<TELEGRAM_WEBHOOK_SECRET>"}'
```

## Environment variables

| Name | Required | Where | Purpose |
| --- | --- | --- | --- |
| `API_KEY` | yes | secret | Key required by private API routes |
| `TELEGRAM_BOT_TOKEN` | yes | secret | Bot token from BotFather for sending replies |
| `TELEGRAM_WEBHOOK_SECRET` | yes | secret | Secret checked against `X-Telegram-Bot-Api-Secret-Token` |
| `TELEGRAM_ALLOWED_USER_ID` | yes | secret | Numeric Telegram user ID allowed to use the bot |
| `OPENROUTER_API_KEY` | yes | secret | OpenRouter API key for LLM workout extraction |
| `LLM_MODEL` | no | var/secret | Optional OpenRouter model slug (default `deepseek/deepseek-chat`) |
| `WEEKLY_SUMMARY_ENABLED` | no | var | Enable/disable the Sunday Spanish companion summary (`true` \| `false`, default `true`) |
| `WEEKLY_SUMMARY_TIMEZONE_OFFSET` | no | var | UTC hour offset for the weekly summary date window (default `-4` for UTC-4) |

Local: copy `.dev.vars.example` to `.dev.vars` and fill in values (gitignored). Production:

```sh
pnpm wrangler secret put API_KEY
pnpm wrangler secret put TELEGRAM_BOT_TOKEN
pnpm wrangler secret put TELEGRAM_WEBHOOK_SECRET
pnpm wrangler secret put TELEGRAM_ALLOWED_USER_ID
pnpm wrangler secret put OPENROUTER_API_KEY
```

Never commit secrets.

## Operations & Runbook

Deployment, monitoring logs, error taxonomy, rate limits, daily 7-day `inbox_messages` retention cron (`0 3 * * *`), D1 backup/export, and secret rotation are documented in [RUNBOOK.md](./RUNBOOK.md).

## Project layout

```
src/index.ts              Worker entry (`fetch` + `scheduled` cron), Hono app factory
src/env.ts                Env augmentation for secrets
src/http/response.ts      Response envelopes and typed error taxonomy
src/http/schemas.ts       Zod request schemas
src/http/security.ts      Constant-time secret comparison
src/http/validation.ts    JSON/query parsing helpers
src/http/middleware/      API-key auth, structured request logging, rate limiting
src/http/routes/          Route modules (health, workouts, exercises, telegram)
src/llm/                  OpenRouter extractor, versioned prompt, Zod validation
src/telegram/             Telegram Bot API client
src/domain/               Domain types, no infrastructure imports
src/db/                   D1 repositories (workouts, exercises, inbox, sessions, analytics)
migrations/               SQL migrations (plain SQL, applied in order)
test/                     Vitest tests (run in workerd, real D1)
RUNBOOK.md                Deployment, monitoring, retention, and backup runbook
wrangler.jsonc            Worker configuration, D1 binding, and cron trigger
```
