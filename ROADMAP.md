# Roadmap

Working plan for Gym Agent. Stages are built in order; each one is finished, tested, and documented before the next starts. This file records stage status, decisions, and open items. User-facing usage docs live in `README.md`.

## Status

| Stage | Scope | Status |
| --- | --- | --- |
| 0 | Worker setup, Hono, health endpoint, tests, deploy | Done |
| 1 | D1 database, schema, migrations, repositories | Done |
| 2 | REST API, API-key auth, CRUD, validation | Done |
| 3 | Telegram bot, webhook, idempotency, allowlist | Done |
| 4 | LLM extraction, structured output, Zod validation | Done |
| 5 | Workout management, corrections, clarification | Done |
| 6 | Historical queries and analytics | Done |
| 7 | Reliability, monitoring, retention, docs | Done |

## Current open items

None. All planned stages (0–7) are complete.

## Stage 0 — Project initialization

Objective: deployable Worker with a health endpoint and a test harness.

Decisions:
- Hono for routing (Workers-native, typed params, middleware).
- `@cloudflare/vitest-plugin` (the Vitest pool package is deprecated and renamed).
- TypeScript 7.0, strict, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`.
- Node 22 pinned in `.nvmrc` and `engines`; Cloudflare account only needed to deploy.
- `pnpm release` for deploy because `pnpm deploy` is a built-in pnpm command.
- LF line endings via `.gitattributes`.

Acceptance: typecheck and tests pass, `pnpm dev` serves `/api/v1/health`, deploy verified with `curl`, README documents commands and env vars. Met and deployed.

## Stage 1 — Database

Objective: schema, migrations, and repositories.

Decisions:
- Plain SQL repositories, no ORM.
- TEXT UUID primary keys generated in the app, so a whole workout writes in one atomic `db.batch()` with known child IDs.
- ISO-8601 UTC TEXT timestamps.
- `workout_type` free text; `source` constrained to `api`/`telegram`.
- `weight_unit` constrained to `kg`/`lb` or `NULL`; `reps`/`weight` nullable because extraction must not invent values.
- `exercises.canonical_name` unique case-insensitively.
- Foreign keys with cascade on `workout_exercises` and `workout_sets`; `exercises` kept.
- `inbox_messages.telegram_update_id` unique, for webhook idempotency.
- Tests run in workerd against real D1. The plugin shares storage within a test file, so `test/setup.ts` truncates tables `beforeEach`.

Acceptance: migrations apply locally and remotely; repository tests cover create, heterogeneous sets, exercise reuse, atomic rollback, pagination, filters, cascade delete, search. Met: 13 tests.

## Stage 2 — REST API

Objective: versioned CRUD API with auth, validation, pagination, and docs.

Decisions:
- Auth via `X-API-Key`, SHA-256 hashed constant-time comparison, fail closed when unset.
- Zod schemas reject unknown fields; errors carry `{ path, message }` details.
- `source` is server-controlled and never accepted from clients.
- PATCH updates workout fields only (`workoutDate`, `workoutType`, `notes`); exercise/set edits belong to Stage 5.
- Pagination `limit` 1–100 (default 20), `offset` ≥ 0; responses include `items`, `total`, `limit`, `offset`.
- Filters `from`, `to` (`YYYY-MM-DD`), `type`.
- `DELETE` returns `{ id, deleted: true }` rather than 204, to keep one JSON envelope.

Acceptance: 16 API tests (auth, validation, CRUD, pagination, filters, errors) plus the existing 13. Met locally and verified live: production `API_KEY` set, deploy at `https://gym-agent.alexanderdev-contact.workers.dev`, every route hit once authorized plus one unauthorized `401`.

## Stage 3 — Telegram

Objective: webhook ingestion with idempotency and no premature acknowledgements.

Decisions:
- `POST /telegram/webhook` verifies `X-Telegram-Bot-Api-Secret-Token` with constant-time comparison (`401` on mismatch, `500` when Telegram secrets are missing/invalid).
- Sender ID allowlist (`TELEGRAM_ALLOWED_USER_ID`) rejects unauthorized or missing senders with `403 forbidden` before persistence and without replying.
- `inbox_messages` row is inserted (`ON CONFLICT (telegram_update_id) DO NOTHING`) with `status = 'processing'` and 7-day `expires_at` before sending any reply; duplicates return `200` `{ status: "duplicate" }`.
- Text-only initially: valid text messages receive an acknowledgement until Stage 4 LLM extraction is wired up; non-text messages receive a clear unsupported-type reply; non-message updates from the allowed user return `200` `{ status: "ignored" }`.
- Reply is sent only after persistence succeeds; `sendMessage` failure marks the inbox row `failed` and returns `500`.
- Env: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_ALLOWED_USER_ID`.

Acceptance: 15 new tests (3 inbox repository + 12 Telegram webhook/client covering misconfig, bad secret, unauthorized sender, duplicate update, unsupported message, persistence failure, and `sendMessage` failure) plus the 33 existing tests (48 total). Met locally and verified live.

## Stage 4 — Extraction

Objective: natural language to validated structured workouts.

Decisions:
- Provider-agnostic `WorkoutExtractor` interface in `src/domain/extraction.ts`.
- OpenRouter chat-completions adapter (`src/llm/openrouter.ts`) with `OPENROUTER_API_KEY` and configurable `LLM_MODEL` (default `deepseek/deepseek-chat`).
- Versioned prompt (`v1` in `src/llm/prompt.ts`) and strict Zod validation (`src/llm/validate.ts`, `MIN_EXTRACTION_CONFIDENCE = 0.6`).
- Never invents reps, weight, unit, or date (`workoutDate: null` falls back to the Telegram message's UTC date when saving); distinguishes per-dumbbell vs. combined weight; normalizes exercise aliases/typos.
- Low-confidence or ambiguous messages trigger a clarification reply without saving a workout; non-workout messages reply without saving.

Acceptance: unit tests for Zod validation and OpenRouter client (`test/extraction.test.ts`), plus webhook integration tests for extracted save, low-confidence clarification, non-workout, and extractor failure (`test/telegram.test.ts`). Met locally.

## Stage 5 — Workout management

Objective: append exercises/sets, correct saved data, delete records, group multi-message sessions, and handle clarification follow-ups without merging distinct workouts by date alone.

Decisions:
- Migration `0002_stage5_management.sql` adds `chat_id`, `bot_message_id`, and `workout_id` to `inbox_messages`, plus `telegram_sessions` (`last_workout_id` and pending clarification state).
- Extraction prompt (`v2`) and schema support `action`: `create` (default), `append`, `update`, `delete`.
- Telegram reply-to-message resolves the exact `workout_id` from `inbox_messages`; otherwise falls back to `telegram_sessions.last_workout_id` only for explicit `append`/`update`/`delete` intents.
- Standalone `create` messages always create a new workout row (never merged by date alone).
- Clarification follow-ups combine the pending message text with the user's reply and clear pending state once resolved.

Acceptance: repository tests for `appendExercises` and `replaceById` (`test/workouts.test.ts`), plus webhook tests for append, reply-targeted update/delete, non-merging creates on the same date, and clarification follow-up (`test/telegram.test.ts`). Met locally.

## Stage 6 — Historical intelligence

Objective: deterministic SQL for aggregates (workouts by date, last session, heaviest lift, weekly sets); LLM only interprets the question and phrases the answer.

Decisions:
- Deterministic SQL analytics repository (`src/db/analytics.ts`, domain types in `src/domain/analytics.ts`) supports `workouts_by_date`, `last_session` (by workout type or exercise name), `heaviest_lift`, and `weekly_sets` (ISO week Monday–Sunday by default).
- Prompt `v4` (`src/llm/prompt.ts`) and Zod schema (`src/llm/validate.ts`) add `action: "query"` with a typed `query` payload.
- OpenRouter adapter implements `phraseQueryAnswer()` to phrase replies in the user's language strictly from the SQL JSON result, with a deterministic plain-text fallback (`formatQueryFallback`) if phrasing fails.

Acceptance: repository tests for ISO week ranges and all 4 deterministic SQL queries (`test/analytics.test.ts`), plus webhook integration test for answering a historical query from D1 (`test/telegram.test.ts`). Met locally.

## Stage 7 — Reliability and operations

Objective: production hardening within Cloudflare free-tier constraints.

Decisions:
- Per-isolate fixed-window rate limiting (`src/http/middleware/rateLimit.ts`): 120 req/min on private API routes, 60 req/min on `/telegram/webhook`, health unrestricted; returns `429 rate_limited` with `Retry-After`.
- Retention cleanup for `inbox_messages` via `inboxRepository.deleteExpired()` and a daily Cloudflare Cron Trigger (`0 3 * * *` in `wrangler.jsonc`) wired to `scheduled()` in `src/index.ts`.
- Structured JSON request logging (`src/http/middleware/logging.ts`) with `X-Request-Id` header and typed `ErrorCode` taxonomy in `src/http/response.ts` (never logs headers, query strings, secrets, or bodies).
- Operational runbook (`RUNBOOK.md`) covering deployment, `wrangler tail`/Observability logs, error taxonomy, D1 `wrangler d1 export` backups, and secret rotation.

Acceptance: tests for `deleteExpired`, `X-Request-Id`, `429 rate_limited` + window reset, and `scheduled()` retention cleanup (`test/inbox.test.ts`, `test/operations.test.ts`). Met locally.

## Standing constraints

- Stay within Cloudflare free-tier allowances; no always-on servers, Docker, Redis, or extra services.
- Strict TypeScript; domain logic stays free of infrastructure imports.
- Every stage ships with tests and documentation updates.
- Never log or commit secrets or unnecessary raw message content.
