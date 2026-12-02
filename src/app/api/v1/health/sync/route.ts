import { NextResponse } from "next/server";
import { z } from "zod";
import { createNeonDb } from "../../../../../db/neon/client";
import {
  type HealthDailyMetricInput,
  type HealthSource,
  type HealthWorkoutInput,
  neonHealthRepository,
} from "../../../../../db/neon/health";

const LB_TO_KG = 0.45359237;
const healthSourceSchema = z.enum(["apple_health", "google_health", "manual"]);

const dailyMetricSchema = z.object({
  metricDate: z.iso.date(),
  source: healthSourceSchema.optional(),
  bodyWeightKg: z.number().min(20).max(400).nullable().optional(),
  bodyWeightLb: z.number().min(44).max(880).nullable().optional(),
  steps: z.number().int().min(0).max(200_000).nullable().optional(),
  activeEnergyKcal: z.number().min(0).max(25_000).nullable().optional(),
  sleepDurationMinutes: z.number().int().min(0).max(1440).nullable().optional(),
  restingHrBpm: z.number().min(20).max(220).nullable().optional(),
  hrvMs: z.number().min(0).max(500).nullable().optional(),
});

const healthWorkoutSchema = z.object({
  externalId: z.string().trim().min(1).max(200),
  source: healthSourceSchema.optional(),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable().optional(),
  durationMinutes: z.number().min(0).max(1440).nullable().optional(),
  activeCaloriesKcal: z.number().min(0).max(15_000).nullable().optional(),
  activityType: z.string().trim().max(120).nullable().optional(),
});

const healthSyncPayloadSchema = z.object({
  source: healthSourceSchema.default("apple_health"),
  // Optional batch arrays
  dailyMetrics: z.array(dailyMetricSchema).max(90).optional(),
  workouts: z.array(healthWorkoutSchema).max(100).optional(),
  // Optional single-day shortcut convenience fields
  date: z.iso.date().optional(),
  bodyWeightKg: z.number().min(20).max(400).nullable().optional(),
  bodyWeightLb: z.number().min(44).max(880).nullable().optional(),
  steps: z.number().int().min(0).max(200_000).nullable().optional(),
  activeEnergyKcal: z.number().min(0).max(25_000).nullable().optional(),
  sleepDurationMinutes: z.number().int().min(0).max(1440).nullable().optional(),
  restingHrBpm: z.number().min(20).max(220).nullable().optional(),
  hrvMs: z.number().min(0).max(500).nullable().optional(),
});

function resolveBodyWeightKg(
  kg: number | null | undefined,
  lb: number | null | undefined,
): number | null | undefined {
  if (kg !== undefined) return kg;
  if (lb !== undefined && lb !== null) {
    return Math.round(lb * LB_TO_KG * 100) / 100;
  }
  return lb === null ? null : undefined;
}

export function normalizeHealthSyncPayload(
  raw: z.infer<typeof healthSyncPayloadSchema>,
): {
  dailyMetrics: HealthDailyMetricInput[];
  workouts: HealthWorkoutInput[];
} {
  const defaultSource: HealthSource = raw.source;
  const dailyMetrics: HealthDailyMetricInput[] = (raw.dailyMetrics ?? []).map(
    (m) => {
      const weightKg = resolveBodyWeightKg(m.bodyWeightKg, m.bodyWeightLb);
      return {
        metricDate: m.metricDate,
        source: m.source ?? defaultSource,
        ...(weightKg !== undefined ? { bodyWeightKg: weightKg } : {}),
        ...(m.steps !== undefined ? { steps: m.steps } : {}),
        ...(m.activeEnergyKcal !== undefined
          ? { activeEnergyKcal: m.activeEnergyKcal }
          : {}),
        ...(m.sleepDurationMinutes !== undefined
          ? { sleepDurationMinutes: m.sleepDurationMinutes }
          : {}),
        ...(m.restingHrBpm !== undefined
          ? { restingHrBpm: m.restingHrBpm }
          : {}),
        ...(m.hrvMs !== undefined ? { hrvMs: m.hrvMs } : {}),
      };
    },
  );

  const hasShortcutFields =
    raw.date !== undefined ||
    raw.bodyWeightKg !== undefined ||
    raw.bodyWeightLb !== undefined ||
    raw.steps !== undefined ||
    raw.activeEnergyKcal !== undefined ||
    raw.sleepDurationMinutes !== undefined ||
    raw.restingHrBpm !== undefined ||
    raw.hrvMs !== undefined;

  if (hasShortcutFields) {
    const metricDate = raw.date ?? new Date().toISOString().slice(0, 10);
    const weightKg = resolveBodyWeightKg(raw.bodyWeightKg, raw.bodyWeightLb);
    dailyMetrics.push({
      metricDate,
      source: defaultSource,
      ...(weightKg !== undefined ? { bodyWeightKg: weightKg } : {}),
      ...(raw.steps !== undefined ? { steps: raw.steps } : {}),
      ...(raw.activeEnergyKcal !== undefined
        ? { activeEnergyKcal: raw.activeEnergyKcal }
        : {}),
      ...(raw.sleepDurationMinutes !== undefined
        ? { sleepDurationMinutes: raw.sleepDurationMinutes }
        : {}),
      ...(raw.restingHrBpm !== undefined
        ? { restingHrBpm: raw.restingHrBpm }
        : {}),
      ...(raw.hrvMs !== undefined ? { hrvMs: raw.hrvMs } : {}),
    });
  }

  const workouts: HealthWorkoutInput[] = (raw.workouts ?? []).map((w) => ({
    externalId: w.externalId,
    source: w.source ?? defaultSource,
    startedAt: w.startedAt,
    ...(w.endedAt !== undefined ? { endedAt: w.endedAt } : {}),
    ...(w.durationMinutes !== undefined
      ? { durationMinutes: w.durationMinutes }
      : {}),
    ...(w.activeCaloriesKcal !== undefined
      ? { activeCaloriesKcal: w.activeCaloriesKcal }
      : {}),
    ...(w.activityType !== undefined ? { activityType: w.activityType } : {}),
  }));

  return { dailyMetrics, workouts };
}

export async function POST(request: Request) {
  const authHeader = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match?.[1]) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  if (!process.env.DATABASE_URL) {
    return NextResponse.json({ error: "db_unconfigured" }, { status: 500 });
  }

  const db = createNeonDb();
  const repo = neonHealthRepository(db);
  const userId = await repo.authenticateSyncToken(match[1]);
  if (!userId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = healthSyncPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_payload", details: parsed.error.issues },
      { status: 400 },
    );
  }

  const normalized = normalizeHealthSyncPayload(parsed.data);
  const result = await repo.upsertHealthData(userId, normalized);
  return NextResponse.json({ ok: true, ...result });
}
