import { createMiddleware } from "hono/factory";

/**
 * Structured JSON request logger.
 * Never logs headers, query strings, or bodies to avoid leaking secrets or personal data.
 */
export const requestLogger = createMiddleware(async (c, next) => {
  const requestId = crypto.randomUUID();
  const startedAt = Date.now();

  await next();

  c.header("X-Request-Id", requestId);
  const status = c.res.status;
  const level = status >= 500 ? "error" : status >= 400 ? "warn" : "info";

  console.log(
    JSON.stringify({
      level,
      event: "http_request",
      requestId,
      method: c.req.method,
      path: c.req.path,
      status,
      durationMs: Date.now() - startedAt,
    }),
  );
});
