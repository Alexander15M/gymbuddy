import { createMiddleware } from "hono/factory";
import { fail } from "../response";

async function digest(value: string): Promise<Uint8Array> {
  const bytes = new TextEncoder().encode(value);
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}

/** Hash both sides so comparison time does not leak the expected key's length. */
async function safeEqual(a: string, b: string): Promise<boolean> {
  const [left, right] = await Promise.all([digest(a), digest(b)]);
  let diff = 0;
  for (let i = 0; i < left.length; i++) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0;
}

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
