import { analyticsRepository } from "../db/analytics";
import type { WeeklyReport } from "../domain/analytics";
import type { WorkoutExtractor } from "../domain/extraction";
import { createOpenRouterExtractor } from "../llm/openrouter";
import { createTelegramClient, type TelegramClient } from "./client";

export interface WeeklySummaryDeps {
  now?: Date;
  createTelegramClient?: (botToken: string) => TelegramClient;
  createWorkoutExtractor?: (env: Env) => WorkoutExtractor;
}

export interface WeeklySummaryRunResult {
  sent: boolean;
  reason?: "disabled" | "misconfigured";
}

function parseChatId(raw: string | undefined): number | null {
  if (!raw || !/^\d+$/.test(raw)) return null;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function parseTimezoneOffsetHours(raw: string | undefined): number {
  if (!raw) return -4;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= -12 && parsed <= 14 ? parsed : -4;
}

export function localIsoDate(now: Date, offsetHours: number): string {
  const shifted = new Date(now.getTime() + offsetHours * 3_600_000);
  return shifted.toISOString().slice(0, 10);
}

export function formatWeeklySummaryFallback(report: WeeklyReport): string {
  const cur = report.currentWeek;
  if (cur.workoutCount === 0) {
    return `Resumen semanal (${cur.fromDate} a ${cur.toDate}): no hubo entrenamientos registrados esta semana. Cuando retomes, aquí sigo para llevar el registro.`;
  }

  const groups = cur.byMuscleGroup
    .map((g) => `- ${g.muscleGroup}: ${g.sets} series`)
    .join("\n");

  return [
    `Resumen semanal (${cur.fromDate} a ${cur.toDate}): ${cur.workoutCount} entrenamiento(s), ${cur.totalSets} series en total.`,
    groups,
  ]
    .filter(Boolean)
    .join("\n");
}

function defaultExtractor(env: Env): WorkoutExtractor {
  return createOpenRouterExtractor({
    apiKey: env.OPENROUTER_API_KEY,
    ...(env.LLM_MODEL ? { model: env.LLM_MODEL } : {}),
  });
}

export async function runWeeklySummary(
  env: Env,
  deps: WeeklySummaryDeps = {},
): Promise<WeeklySummaryRunResult> {
  if (env.WEEKLY_SUMMARY_ENABLED?.trim().toLowerCase() === "false") {
    console.log(
      JSON.stringify({
        level: "info",
        event: "weekly_summary_skipped",
        reason: "disabled",
      }),
    );
    return { sent: false, reason: "disabled" };
  }

  const chatId = parseChatId(env.TELEGRAM_ALLOWED_USER_ID);
  if (!chatId || !env.TELEGRAM_BOT_TOKEN) {
    console.warn(
      JSON.stringify({
        level: "warn",
        event: "weekly_summary_skipped",
        reason: "misconfigured",
      }),
    );
    return { sent: false, reason: "misconfigured" };
  }

  const now = deps.now ?? new Date();
  const offsetHours = parseTimezoneOffsetHours(
    env.WEEKLY_SUMMARY_TIMEZONE_OFFSET,
  );
  const referenceDate = localIsoDate(now, offsetHours);

  const report = await analyticsRepository(env.DB).weeklyReport(referenceDate);

  let text = formatWeeklySummaryFallback(report);
  const extractorFactory =
    deps.createWorkoutExtractor ??
    (env.OPENROUTER_API_KEY ? defaultExtractor : undefined);

  if (extractorFactory) {
    const extractor = extractorFactory(env);
    if (extractor.phraseWeeklySummary) {
      try {
        text = await extractor.phraseWeeklySummary(report);
      } catch {
        // Keep deterministic Spanish fallback if phrasing fails.
      }
    }
  }

  const clientFactory = deps.createTelegramClient ?? createTelegramClient;
  await clientFactory(env.TELEGRAM_BOT_TOKEN).sendMessage(chatId, text);

  console.log(
    JSON.stringify({
      level: "info",
      event: "weekly_summary_sent",
      workouts: report.currentWeek.workoutCount,
      totalSets: report.currentWeek.totalSets,
    }),
  );

  return { sent: true };
}
