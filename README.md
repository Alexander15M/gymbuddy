# Gym Agent

Standalone microservice that turns natural-language gym messages (via Telegram) into structured workout records, exposed through a REST API.

Stack: TypeScript, Cloudflare Workers, Hono, D1 (from Stage 1), Vitest.

Status: **Stage 0** (project setup and health endpoint).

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
| `pnpm release` | Deploy to Cloudflare (not `pnpm deploy`, which is a built-in pnpm command) |

## Deploy and verify

```sh
pnpm wrangler login      # one-time browser login
pnpm release
curl https://gym-agent.<your-subdomain>.workers.dev/api/v1/health
# {"data":{"status":"ok","apiVersion":"v1"}}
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
test/                     Vitest tests (run in workerd)
wrangler.jsonc            Worker configuration
```
