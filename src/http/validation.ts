import type { Context } from "hono";
import type { z } from "zod";
import { fail } from "./response";

export function validationError(
  c: Context,
  error: z.ZodError,
  message: string,
): Response {
  const details = error.issues.map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
  }));
  return fail(c, 400, "validation_error", message, details);
}

/** Reads a JSON body, returning a typed value or a 400 response. */
export async function readJson<T>(
  c: Context,
  schema: z.ZodType<T>,
): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return {
      ok: false,
      response: fail(c, 400, "invalid_json", "Request body must be valid JSON."),
    };
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      response: validationError(c, parsed.error, "Invalid request body."),
    };
  }
  return { ok: true, data: parsed.data };
}

export function readQuery<T>(
  c: Context,
  schema: z.ZodType<T>,
): { ok: true; data: T } | { ok: false; response: Response } {
  const parsed = schema.safeParse(c.req.query());
  if (!parsed.success) {
    return {
      ok: false,
      response: validationError(c, parsed.error, "Invalid query parameters."),
    };
  }
  return { ok: true, data: parsed.data };
}
