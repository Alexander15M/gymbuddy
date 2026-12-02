import { NextResponse } from "next/server";
import { z } from "zod";
import { neonAnalyticsRepository } from "../../../../db/neon/analytics";
import { neonChatRepository } from "../../../../db/neon/chat";
import { createNeonDb } from "../../../../db/neon/client";
import { neonHealthRepository } from "../../../../db/neon/health";
import { neonWorkoutsRepository } from "../../../../db/neon/workouts";
import { computeExerciseProjections } from "../../../../domain/projections";
import { computeTonnageSummary } from "../../../../domain/tonnage";
import type { Workout } from "../../../../domain/workout";
import { requireApprovedUser } from "../../../../lib/auth/access";
import {
  generateGroundedCoachReply,
  summarizeWorkoutsForCoach,
} from "../../../../lib/coach/openrouter";
import { localIsoDate } from "../../../../telegram/weeklySummaryFormat";

const DAILY_CHAT_LIMIT = 25;

const chatRequestSchema = z.object({
  message: z.string().trim().min(1).max(1500),
});

export async function GET() {
  const auth = await requireApprovedUser();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const db = createNeonDb();
  const chatRepo = neonChatRepository(db);
  const [messages, dailyUsed] = await Promise.all([
    chatRepo.listRecent(auth.ctx.user.id, 30),
    chatRepo.countUserMessagesToday(auth.ctx.user.id),
  ]);

  return NextResponse.json({
    messages,
    dailyUsed,
    dailyLimit: DAILY_CHAT_LIMIT,
  });
}

export async function POST(request: Request) {
  const auth = await requireApprovedUser();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const openRouterKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!openRouterKey) {
    return NextResponse.json(
      { error: "coach_unconfigured" },
      { status: 500 },
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = chatRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_message" }, { status: 400 });
  }

  const db = createNeonDb();
  const chatRepo = neonChatRepository(db);
  const dailyUsed = await chatRepo.countUserMessagesToday(auth.ctx.user.id);
  if (dailyUsed >= DAILY_CHAT_LIMIT) {
    return NextResponse.json(
      {
        error: "daily_limit_reached",
        dailyUsed,
        dailyLimit: DAILY_CHAT_LIMIT,
      },
      { status: 429 },
    );
  }

  const workoutsRepo = neonWorkoutsRepository(db);
  const analyticsRepo = neonAnalyticsRepository(db);
  const healthRepo = neonHealthRepository(db);

  const allWorkouts: Workout[] = [];
  let offset = 0;
  while (allWorkouts.length < 200) {
    const page = await workoutsRepo.list(auth.ctx.user.id, {
      limit: 100,
      offset,
    });
    allWorkouts.push(...page.items);
    if (allWorkouts.length >= page.total || page.items.length < 100) break;
    offset += 100;
  }

  const referenceDate = localIsoDate(
    new Date(),
    auth.ctx.appUser.timezoneOffsetMinutes / 60,
  );

  const [weeklyReport, healthSnapshot, history] = await Promise.all([
    analyticsRepo.weeklyReport(auth.ctx.user.id, referenceDate),
    healthRepo.getRecentSnapshot(auth.ctx.user.id),
    chatRepo.listRecent(auth.ctx.user.id, 10),
  ]);

  const latestMetric = healthSnapshot.dailyMetrics[0] ?? null;
  const latestWithBw = healthSnapshot.dailyMetrics.find(
    (m) => m.bodyWeightKg !== null,
  );
  const bodyWeightKg = latestWithBw?.bodyWeightKg ?? null;

  const tonnage = computeTonnageSummary(
    allWorkouts,
    auth.ctx.appUser.preferredUnit,
    referenceDate,
  );
  const projections = computeExerciseProjections(
    allWorkouts,
    auth.ctx.appUser.preferredUnit,
    referenceDate,
    bodyWeightKg,
  ).slice(0, 12);

  const reply = await generateGroundedCoachReply({
    apiKey: openRouterKey,
    ...(process.env.LLM_MODEL ? { model: process.env.LLM_MODEL } : {}),
    message: parsed.data.message,
    history: history.map((m) => ({ role: m.role, content: m.content })),
    context: {
      referenceDate,
      preferredUnit: auth.ctx.appUser.preferredUnit,
      tonnage,
      weeklyReport,
      projections,
      recentWorkouts: summarizeWorkoutsForCoach(allWorkouts),
      health: latestMetric
        ? {
            latestMetricDate: latestMetric.metricDate,
            bodyWeightKg,
            sleepHours:
              latestMetric.sleepDurationMinutes !== null
                ? Math.round((latestMetric.sleepDurationMinutes / 60) * 10) / 10
                : null,
            restingHrBpm: latestMetric.restingHrBpm,
            hrvMs: latestMetric.hrvMs,
            steps: latestMetric.steps,
          }
        : null,
    },
  });

  await chatRepo.appendTurn(auth.ctx.user.id, parsed.data.message, reply);

  return NextResponse.json({
    reply,
    dailyUsed: dailyUsed + 1,
    dailyLimit: DAILY_CHAT_LIMIT,
  });
}
