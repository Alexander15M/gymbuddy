import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

/** Success envelope: every successful JSON response is `{ data }`. */
export function ok<T>(c: Context, data: T, status: ContentfulStatusCode = 200) {
  return c.json({ data }, status);
}

/** Error envelope: every error JSON response is `{ error: { code, message } }`. */
export function fail(
  c: Context,
  status: ContentfulStatusCode,
  code: string,
  message: string,
) {
  return c.json({ error: { code, message } }, status);
}
