import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

interface ErrorDetail {
  path: string;
  message: string;
}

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
  details?: ErrorDetail[],
) {
  return c.json(
    details && details.length > 0
      ? { error: { code, message, details } }
      : { error: { code, message } },
    status,
  );
}
