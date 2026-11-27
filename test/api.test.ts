import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import app from "../src/index";

const BASE = "http://example.com";
const KEY = "test-api-key";

function request(path: string, init: RequestInit = {}): Promise<Response> {
  return exports.default.fetch(new Request(`${BASE}${path}`, init));
}

function jsonRequest(
  path: string,
  method: string,
  body: unknown,
  key: string | null = KEY,
): Promise<Response> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (key) headers["X-API-Key"] = key;
  return request(path, { method, headers, body: JSON.stringify(body) });
}

const validWorkout = {
  workoutDate: "2026-11-20",
  workoutType: "push",
  notes: "felt strong",
  exercises: [
    {
      name: "Bench Press",
      muscleGroup: "chest",
      equipment: "barbell",
      sets: [
        { reps: 10, weight: 40, weightUnit: "kg" },
        { reps: 10, weight: 40, weightUnit: "kg" },
      ],
    },
  ],
};

async function createWorkout() {
  const res = await jsonRequest("/api/v1/workouts", "POST", validWorkout);
  expect(res.status).toBe(201);
  const body = (await res.json()) as { data: { id: string } };
  return body.data.id;
}

describe("authentication", () => {
  it("keeps health public", async () => {
    const res = await request("/api/v1/health");
    expect(res.status).toBe(200);
  });

  it("rejects a missing or invalid API key with 401", async () => {
    for (const key of [null, "wrong-key"]) {
      const res = await request("/api/v1/workouts", {
        headers: key ? { "X-API-Key": key } : {},
      });
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({
        error: { code: "unauthorized", message: "Missing or invalid API key." },
      });
    }
  });

  it("protects every private route", async () => {
    for (const path of [
      "/api/v1/workouts",
      "/api/v1/workouts/does-not-exist",
      "/api/v1/exercises",
    ]) {
      const res = await request(path);
      expect(res.status).toBe(401);
    }
  });

  it("accepts the configured API key", async () => {
    const res = await request("/api/v1/workouts", {
      headers: { "X-API-Key": KEY },
    });
    expect(res.status).toBe(200);
  });

  it("returns 500 server_misconfigured when API_KEY is unset", async () => {
    const res = await app.fetch(
      new Request(`${BASE}/api/v1/workouts`, { headers: { "X-API-Key": KEY } }),
      { ...env, API_KEY: "" },
    );
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error: {
        code: "server_misconfigured",
        message: "API authentication is not configured.",
      },
    });
  });
});

describe("POST /api/v1/workouts", () => {
  it("creates a workout and returns it with source api", async () => {
    const res = await jsonRequest("/api/v1/workouts", "POST", validWorkout);
    expect(res.status).toBe(201);

    const { data } = (await res.json()) as {
      data: { id: string; source: string; exercises: unknown[] };
    };
    expect(data.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(data.source).toBe("api");
    expect(data.exercises).toHaveLength(1);
  });

  it("rejects invalid JSON", async () => {
    const res = await request("/api/v1/workouts", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": KEY },
      body: "{not json",
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: { code: "invalid_json", message: "Request body must be valid JSON." },
    });
  });

  it("rejects unknown fields and reports their path", async () => {
    const res = await jsonRequest("/api/v1/workouts", "POST", {
      ...validWorkout,
      source: "telegram",
    });
    expect(res.status).toBe(400);

    const body = (await res.json()) as {
      error: { code: string; details: { path: string }[] };
    };
    expect(body.error.code).toBe("validation_error");
    expect(body.error.details.map((d) => d.path)).toContain("");
  });

  it("rejects a weight unit without a weight", async () => {
    const res = await jsonRequest("/api/v1/workouts", "POST", {
      workoutDate: "2026-11-20",
      workoutType: "push",
      exercises: [{ name: "Bench Press", sets: [{ reps: 10, weightUnit: "kg" }] }],
    });
    expect(res.status).toBe(400);

    const body = (await res.json()) as { error: { details: { path: string }[] } };
    expect(body.error.details.map((d) => d.path)).toContain("exercises.0.sets.0.weight");
  });

  it("rejects an invalid date", async () => {
    const res = await jsonRequest("/api/v1/workouts", "POST", {
      ...validWorkout,
      workoutDate: "2026-02-31",
    });
    expect(res.status).toBe(400);
  });

  it("rejects empty optional exercise metadata strings", async () => {
    const res = await jsonRequest("/api/v1/workouts", "POST", {
      workoutDate: "2026-11-20",
      workoutType: "push",
      exercises: [{ name: "Bench Press", muscleGroup: "   ", sets: [] }],
    });
    expect(res.status).toBe(400);
  });
});

describe("GET /api/v1/workouts", () => {
  it("paginates and filters by date and type", async () => {
    await jsonRequest("/api/v1/workouts", "POST", {
      ...validWorkout,
      workoutDate: "2026-10-01",
      workoutType: "push",
    });
    await jsonRequest("/api/v1/workouts", "POST", {
      ...validWorkout,
      workoutDate: "2026-10-15",
      workoutType: "pull",
    });
    await jsonRequest("/api/v1/workouts", "POST", {
      ...validWorkout,
      workoutDate: "2026-10-30",
      workoutType: "push",
    });

    const res = await request("/api/v1/workouts?type=push&limit=1&offset=0", {
      headers: { "X-API-Key": KEY },
    });
    expect(res.status).toBe(200);

    const { data } = (await res.json()) as {
      data: {
        items: { workoutDate: string }[];
        total: number;
        limit: number;
        offset: number;
      };
    };
    expect(data.total).toBe(2);
    expect(data.limit).toBe(1);
    expect(data.offset).toBe(0);
    expect(data.items.map((w) => w.workoutDate)).toEqual(["2026-10-30"]);

    const ranged = await request(
      "/api/v1/workouts?from=2026-10-10&to=2026-10-20",
      { headers: { "X-API-Key": KEY } },
    );
    const rangedBody = (await ranged.json()) as {
      data: { items: { workoutDate: string }[]; total: number };
    };
    expect(rangedBody.data.total).toBe(1);
    expect(rangedBody.data.items[0]?.workoutDate).toBe("2026-10-15");
  });

  it("rejects invalid pagination and inverted ranges", async () => {
    for (const query of ["limit=0", "limit=101", "offset=-1", "from=2026-10-20&to=2026-10-01", "limit=abc"]) {
      const res = await request(`/api/v1/workouts?${query}`, {
        headers: { "X-API-Key": KEY },
      });
      expect(res.status).toBe(400);
    }
  });
});

describe("workout item routes", () => {
  it("gets a workout by id and returns 404 for unknown ids", async () => {
    const id = await createWorkout();

    const found = await request(`/api/v1/workouts/${id}`, {
      headers: { "X-API-Key": KEY },
    });
    expect(found.status).toBe(200);

    const missing = await request(`/api/v1/workouts/unknown`, {
      headers: { "X-API-Key": KEY },
    });
    expect(missing.status).toBe(404);
  });

  it("patches workout fields and bumps updatedAt", async () => {
    const id = await createWorkout();
    const before = (await (
      await request(`/api/v1/workouts/${id}`, { headers: { "X-API-Key": KEY } })
    ).json()) as { data: { updatedAt: string } };

    const res = await jsonRequest(`/api/v1/workouts/${id}`, "PATCH", {
      workoutType: "upper",
      notes: null,
    });
    expect(res.status).toBe(200);

    const { data } = (await res.json()) as {
      data: { workoutType: string; notes: string | null; updatedAt: string };
    };
    expect(data.workoutType).toBe("upper");
    expect(data.notes).toBeNull();
    expect(data.updatedAt >= before.data.updatedAt).toBe(true);
  });

  it("rejects an empty patch and patching an unknown id", async () => {
    const id = await createWorkout();

    const empty = await jsonRequest(`/api/v1/workouts/${id}`, "PATCH", {});
    expect(empty.status).toBe(400);

    const missing = await jsonRequest("/api/v1/workouts/unknown", "PATCH", {
      workoutType: "upper",
    });
    expect(missing.status).toBe(404);
  });

  it("deletes a workout and then reports it missing", async () => {
    const id = await createWorkout();

    const res = await request(`/api/v1/workouts/${id}`, {
      method: "DELETE",
      headers: { "X-API-Key": KEY },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { id, deleted: true } });

    const again = await request(`/api/v1/workouts/${id}`, {
      headers: { "X-API-Key": KEY },
    });
    expect(again.status).toBe(404);
  });
});

describe("GET /api/v1/exercises", () => {
  it("lists and searches exercises", async () => {
    await createWorkout();

    const res = await request("/api/v1/exercises?search=bench", {
      headers: { "X-API-Key": KEY },
    });
    expect(res.status).toBe(200);

    const { data } = (await res.json()) as {
      data: {
        items: { canonicalName: string }[];
        total: number;
        limit: number;
        offset: number;
      };
    };
    expect(data.total).toBe(1);
    expect(data.items[0]?.canonicalName).toBe("Bench Press");
    expect(data.limit).toBe(20);
  });
});
