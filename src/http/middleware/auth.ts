import { createMiddleware } from "hono/factory";
import { fail } from "../response";
import { safeEqual } from "../security";

export const apiKeyAuth = createMiddleware<{ Bindings: Env }>(async (c, next) => {
  const expected = c.env.API_KEY;
  if (!expected) {
    return fail(
      c,
      500,
      "server_misconfigured",
      "API authentication is not configured.",
    );
  }

  const provided = c.req.header("X-API-Key");
  if (!provided || !(await safeEqual(provided, expected))) {
    return fail(c, 401, "unauthorized", "Missing or invalid API key.");
  }

  await next();
});
