import Link from "next/link";
import { neonChatRepository } from "../db/neon/chat";
import { createNeonDb } from "../db/neon/client";
import { neonHealthRepository } from "../db/neon/health";
import { neonWorkoutsRepository } from "../db/neon/workouts";
import { computeExerciseProjections } from "../domain/projections";
import { computeTonnageSummary } from "../domain/tonnage";
import { getAuthenticatedAppUser } from "../lib/auth/access";
import { isNeonAuthConfigured } from "../lib/auth/server";
import { localIsoDate } from "../telegram/weeklySummaryFormat";
import { AccountPanel } from "./components/AccountPanel";
import { CoachChatPanel } from "./components/CoachChatPanel";
import { HealthSyncPanel } from "./components/HealthSyncPanel";
import { ProjectionsPanel } from "./components/ProjectionsPanel";
import { TonnageDashboard } from "./components/TonnageDashboard";
import { WorkoutHistoryEditor } from "./components/WorkoutHistoryEditor";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const authConfigured = isNeonAuthConfigured();
  const ctx = authConfigured ? await getAuthenticatedAppUser() : null;

  let dashboardData: {
    tonnage: ReturnType<typeof computeTonnageSummary>;
    projections: ReturnType<typeof computeExerciseProjections>;
    chatMessages: Array<{ id: string; role: "user" | "assistant"; content: string }>;
    chatDailyUsed: number;
    recentWorkouts: Awaited<
      ReturnType<ReturnType<typeof neonWorkoutsRepository>["list"]>
    >;
    syncTokens: Awaited<
      ReturnType<ReturnType<typeof neonHealthRepository>["listSyncTokens"]>
    >;
    latestMetric: {
      metricDate: string;
      source: string;
      bodyWeightKg: number | null;
      steps: number | null;
      activeEnergyKcal: number | null;
      sleepDurationMinutes: number | null;
      restingHrBpm: number | null;
      hrvMs: number | null;
    } | null;
  } | null = null;

  if (ctx && ctx.appUser.accessStatus === "approved" && process.env.DATABASE_URL) {
    const db = createNeonDb();
    const workoutsRepo = neonWorkoutsRepository(db);
    const healthRepo = neonHealthRepository(db);
    const chatRepo = neonChatRepository(db);

    const [
      recentWorkouts,
      allForAnalytics,
      syncTokens,
      healthSnapshot,
      chatHistory,
      chatDailyUsed,
    ] = await Promise.all([
      workoutsRepo.list(ctx.user.id, { limit: 25, offset: 0 }),
      workoutsRepo.list(ctx.user.id, { limit: 100, offset: 0 }),
      healthRepo.listSyncTokens(ctx.user.id),
      healthRepo.getRecentSnapshot(ctx.user.id),
      chatRepo.listRecent(ctx.user.id, 30),
      chatRepo.countUserMessagesToday(ctx.user.id),
    ]);

    const referenceDate = localIsoDate(
      new Date(),
      ctx.appUser.timezoneOffsetMinutes / 60,
    );
    const firstMetric = healthSnapshot.dailyMetrics[0];
    const latestWithBw = healthSnapshot.dailyMetrics.find(
      (m) => m.bodyWeightKg !== null,
    );

    dashboardData = {
      tonnage: computeTonnageSummary(
        allForAnalytics.items,
        ctx.appUser.preferredUnit,
        referenceDate,
      ),
      projections: computeExerciseProjections(
        allForAnalytics.items,
        ctx.appUser.preferredUnit,
        referenceDate,
        latestWithBw?.bodyWeightKg ?? null,
      ),
      chatMessages: chatHistory.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
      })),
      chatDailyUsed,
      recentWorkouts,
      syncTokens,
      latestMetric: firstMetric
        ? {
            metricDate: firstMetric.metricDate,
            source: firstMetric.source,
            bodyWeightKg: firstMetric.bodyWeightKg,
            steps: firstMetric.steps,
            activeEnergyKcal: firstMetric.activeEnergyKcal,
            sleepDurationMinutes: firstMetric.sleepDurationMinutes,
            restingHrBpm: firstMetric.restingHrBpm,
            hrvMs: firstMetric.hrvMs,
          }
        : null,
    };
  }

  return (
    <main
      style={{
        maxWidth: "820px",
        margin: "0 auto",
        padding: "2.5rem 1.25rem 4rem",
        lineHeight: 1.6,
        display: "grid",
        gap: "1.25rem",
      }}
    >
      <header>
        <h1 style={{ margin: "0 0 0.35rem" }}>Gym Agent</h1>
        <p style={{ color: "#93a4bd", margin: 0 }}>
          Multi-user Neon Postgres companion + Telegram workout logger.
        </p>
      </header>

      {!authConfigured ? (
        <section
          style={{
            padding: "1.25rem",
            backgroundColor: "#131a26",
            border: "1px solid #253147",
            borderRadius: "12px",
            color: "#93a4bd",
          }}
        >
          Configure <code>DATABASE_URL</code>, <code>NEON_AUTH_BASE_URL</code>,
          and <code>NEON_AUTH_COOKIE_SECRET</code> in <code>.env.local</code>{" "}
          to enable sign-in, dashboard analytics, and Telegram linking.
        </section>
      ) : !ctx ? (
        <section
          style={{
            padding: "1.25rem",
            backgroundColor: "#131a26",
            border: "1px solid #253147",
            borderRadius: "12px",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "1rem",
          }}
        >
          <span style={{ color: "#93a4bd" }}>
            Sign in to link your Telegram bot and view your training data.
          </span>
          <Link
            href="/login"
            style={{
              padding: "0.55rem 1rem",
              borderRadius: "8px",
              backgroundColor: "#38bdf8",
              color: "#0b0f17",
              fontWeight: 600,
              textDecoration: "none",
            }}
          >
            Sign in
          </Link>
        </section>
      ) : (
        <>
          <AccountPanel
            email={ctx.user.email}
            accessStatus={ctx.appUser.accessStatus}
            telegramLinked={ctx.appUser.telegramUserId !== null}
            telegramUsername={ctx.appUser.telegramUsername}
          />

          {dashboardData && (
            <>
              <TonnageDashboard initialSummary={dashboardData.tonnage} />
              <ProjectionsPanel initialProjections={dashboardData.projections} />
              <CoachChatPanel
                initialMessages={dashboardData.chatMessages}
                initialDailyUsed={dashboardData.chatDailyUsed}
                dailyLimit={25}
              />
              <HealthSyncPanel
                initialTokens={dashboardData.syncTokens}
                latestMetric={dashboardData.latestMetric}
              />
              <WorkoutHistoryEditor
                initialWorkouts={dashboardData.recentWorkouts.items}
                totalCount={dashboardData.recentWorkouts.total}
              />
            </>
          )}
        </>
      )}
    </main>
  );
}
