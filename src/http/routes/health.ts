import { Hono } from "hono";
import { fail, ok } from "../response";

export const health = new Hono<{ Bindings: Env }>();

health.get("/", (c) => ok(c, { status: "ok", apiVersion: "v1" }));

health.all("/", (c) => {
  c.header("Allow", "GET");
  return fail(c, 405, "method_not_allowed", "Use GET.");
});
