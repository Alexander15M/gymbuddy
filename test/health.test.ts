import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const BASE = "http://example.com";

describe("GET /api/v1/health", () => {
  it("returns 200 with status ok", async () => {
    const res = await exports.default.fetch(`${BASE}/api/v1/health`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual({ data: { status: "ok", apiVersion: "v1" } });
  });

  it("rejects other methods with 405 and an Allow header", async () => {
    const res = await exports.default.fetch(`${BASE}/api/v1/health`, { method: "POST" });
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("GET");
    expect(await res.json()).toEqual({
      error: { code: "method_not_allowed", message: "Use GET." },
    });
  });
});

describe("unknown routes", () => {
  it("returns 404 in the standard error envelope", async () => {
    const res = await exports.default.fetch(`${BASE}/nope`);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      error: { code: "not_found", message: "Route not found." },
    });
  });
});
