import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import type { NeonDatabase } from "./client";
import {
  appUsers,
  healthDailyMetrics,
  healthSyncTokens,
  healthWorkouts,
} from "./schema";

export type HealthSource = "apple_health" | "google_health" | "manual";

export interface HealthDailyMetricInput {
  metricDate: string;
  source: HealthSource;
  bodyWeightKg?: number | null;
  steps?: number | null;
  activeEnergyKcal?: number | null;
  sleepDurationMinutes?: number | null;
  restingHrBpm?: number | null;
  hrvMs?: number | null;
}

export interface HealthWorkoutInput {
  externalId: string;
  source: HealthSource;
  startedAt: string;
  endedAt?: string | null;
  durationMinutes?: number | null;
  activeCaloriesKcal?: number | null;
  activityType?: string | null;
}

export type HealthDailyMetricRecord = typeof healthDailyMetrics.$inferSelect;
export type HealthWorkoutRecord = typeof healthWorkouts.$inferSelect;

function hashToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

export function neonHealthRepository(db: NeonDatabase) {
  return {
    async createSyncToken(userId: string, label: string): Promise<{
      id: string;
      label: string;
      token: string;
      createdAt: string;
    }> {
      const id = crypto.randomUUID();
      const rawToken = `gym_hs_${randomBytes(24).toString("hex")}`;
      const now = new Date();
      await db.insert(healthSyncTokens).values({
        id,
        userId,
        tokenHash: hashToken(rawToken),
        label: label.trim() || "Health Sync",
        createdAt: now,
      });
      return {
        id,
        label: label.trim() || "Health Sync",
        token: rawToken,
        createdAt: now.toISOString(),
      };
    },

    async listSyncTokens(userId: string) {
      const rows = await db
        .select({
          id: healthSyncTokens.id,
          label: healthSyncTokens.label,
          lastUsedAt: healthSyncTokens.lastUsedAt,
          createdAt: healthSyncTokens.createdAt,
        })
        .from(healthSyncTokens)
        .where(eq(healthSyncTokens.userId, userId))
        .orderBy(desc(healthSyncTokens.createdAt));

      return rows.map((r) => ({
        id: r.id,
        label: r.label,
        lastUsedAt: r.lastUsedAt ? r.lastUsedAt.toISOString() : null,
        createdAt: r.createdAt.toISOString(),
      }));
    },

    async revokeSyncToken(userId: string, tokenId: string): Promise<boolean> {
      const deleted = await db
        .delete(healthSyncTokens)
        .where(
          and(
            eq(healthSyncTokens.id, tokenId),
            eq(healthSyncTokens.userId, userId),
          ),
        )
        .returning({ id: healthSyncTokens.id });
      return deleted.length > 0;
    },

    async authenticateSyncToken(rawToken: string): Promise<string | null> {
      const tokenHash = hashToken(rawToken.trim());
      const [row] = await db
        .select({
          id: healthSyncTokens.id,
          userId: healthSyncTokens.userId,
          accessStatus: appUsers.accessStatus,
        })
        .from(healthSyncTokens)
        .innerJoin(appUsers, eq(appUsers.userId, healthSyncTokens.userId))
        .where(eq(healthSyncTokens.tokenHash, tokenHash))
        .limit(1);

      if (!row || row.accessStatus !== "approved") return null;

      await db
        .update(healthSyncTokens)
        .set({ lastUsedAt: new Date() })
        .where(eq(healthSyncTokens.id, row.id));

      return row.userId;
    },

    async upsertHealthData(
      userId: string,
      input: {
        dailyMetrics: HealthDailyMetricInput[];
        workouts: HealthWorkoutInput[];
      },
    ): Promise<{ metricsUpserted: number; workoutsUpserted: number }> {
      const now = new Date();
      let metricsUpserted = 0;

      for (const m of input.dailyMetrics) {
        await db
          .insert(healthDailyMetrics)
          .values({
            id: crypto.randomUUID(),
            userId,
            metricDate: m.metricDate,
            source: m.source,
            bodyWeightKg: m.bodyWeightKg ?? null,
            steps: m.steps ?? null,
            activeEnergyKcal: m.activeEnergyKcal ?? null,
            sleepDurationMinutes: m.sleepDurationMinutes ?? null,
            restingHrBpm: m.restingHrBpm ?? null,
            hrvMs: m.hrvMs ?? null,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: [
              healthDailyMetrics.userId,
              healthDailyMetrics.metricDate,
              healthDailyMetrics.source,
            ],
            set: {
              bodyWeightKg: sql`coalesce(EXCLUDED.body_weight_kg, ${healthDailyMetrics.bodyWeightKg})`,
              steps: sql`coalesce(EXCLUDED.steps, ${healthDailyMetrics.steps})`,
              activeEnergyKcal: sql`coalesce(EXCLUDED.active_energy_kcal, ${healthDailyMetrics.activeEnergyKcal})`,
              sleepDurationMinutes: sql`coalesce(EXCLUDED.sleep_duration_minutes, ${healthDailyMetrics.sleepDurationMinutes})`,
              restingHrBpm: sql`coalesce(EXCLUDED.resting_hr_bpm, ${healthDailyMetrics.restingHrBpm})`,
              hrvMs: sql`coalesce(EXCLUDED.hrv_ms, ${healthDailyMetrics.hrvMs})`,
              updatedAt: now,
            },
          });
        metricsUpserted++;
      }

      let workoutsUpserted = 0;
      for (const w of input.workouts) {
        await db
          .insert(healthWorkouts)
          .values({
            id: crypto.randomUUID(),
            userId,
            externalId: w.externalId,
            source: w.source,
            startedAt: new Date(w.startedAt),
            endedAt: w.endedAt ? new Date(w.endedAt) : null,
            durationMinutes: w.durationMinutes ?? null,
            activeCaloriesKcal: w.activeCaloriesKcal ?? null,
            activityType: w.activityType ?? null,
          })
          .onConflictDoUpdate({
            target: [
              healthWorkouts.userId,
              healthWorkouts.source,
              healthWorkouts.externalId,
            ],
            set: {
              startedAt: sql`EXCLUDED.started_at`,
              endedAt: sql`EXCLUDED.ended_at`,
              durationMinutes: sql`coalesce(EXCLUDED.duration_minutes, ${healthWorkouts.durationMinutes})`,
              activeCaloriesKcal: sql`coalesce(EXCLUDED.active_calories_kcal, ${healthWorkouts.activeCaloriesKcal})`,
              activityType: sql`coalesce(EXCLUDED.activity_type, ${healthWorkouts.activityType})`,
            },
          });
        workoutsUpserted++;
      }

      return { metricsUpserted, workoutsUpserted };
    },

    async getRecentSnapshot(userId: string): Promise<{
      dailyMetrics: HealthDailyMetricRecord[];
      workouts: HealthWorkoutRecord[];
    }> {
      const [dailyMetrics, workouts] = await Promise.all([
        db
          .select()
          .from(healthDailyMetrics)
          .where(eq(healthDailyMetrics.userId, userId))
          .orderBy(desc(healthDailyMetrics.metricDate))
          .limit(7),
        db
          .select()
          .from(healthWorkouts)
          .where(eq(healthWorkouts.userId, userId))
          .orderBy(desc(healthWorkouts.startedAt))
          .limit(5),
      ]);

      return { dailyMetrics, workouts };
    },
  };
}
