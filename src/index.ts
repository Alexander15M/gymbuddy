import { Hono } from "hono";
import { fail } from "./http/response";
import { health } from "./http/routes/health";

const app = new Hono<{ Bindings: Env }>();

app.route("/api/v1/health", health);

app.notFound((c) => fail(c, 404, "not_found", "Route not found."));

app.onError((err, c) => {
  // Log the error name only: messages could contain personal data.
  console.error(JSON.stringify({ level: "error", event: "unhandled", name: err.name }));
  return fail(c, 500, "internal_error", "Internal server error.");
});

export default app;
