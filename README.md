# Gym Agent

Standalone microservice that turns natural-language gym messages (via Telegram) into structured workout records, exposed through a REST API.

Stack: TypeScript, Cloudflare Workers, Hono, D1, Vitest.

Status: **Stage 1** (D1 schema, migrations, repositories). REST API CRUD lands in Stage 2.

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
- `inbox_messages.telegram_update_id` is unique, which gives webhook idempotency. `expires_at` supports raw-message retention cleanup.

```sh
pnpm db:migrate:local    # local dev database under .wrangler/
pnpm db:migrate:remote   # deployed database
```

## API

### Response envelope

Success: `{ "data": ... }`. Error: `{ "error": { "code": "...", "message": "..." } }`.

### `GET /api/v1/health`

No authentication. Liveness probe.

`200 OK`
```json
{ "data": { "status": "ok", "apiVersion": "v1" } }
```

Other methods return `405` with an `Allow: GET` header. Unknown paths return `404 not_found`.

## Environment variables

None required yet. Local values go in `.dev.vars` (gitignored; see `.dev.vars.example`). Production secrets use `wrangler secret put <NAME>`. Each stage documents the variables it adds here.

## Project layout

```
src/index.ts              Worker entry, Hono app, global 404/500 handlers
src/http/response.ts      Response envelope helpers
src/http/routes/          Route modules
src/domain/               Domain types, no infrastructure imports
src/db/                   D1 repositories
migrations/               SQL migrations (plain SQL, applied in order)
test/                     Vitest tests (run in workerd, real D1)
wrangler.jsonc            Worker configuration and D1 binding
```
