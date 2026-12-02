import type { WeeklyReport } from "../../domain/analytics";
import type { ExerciseProjection } from "../../domain/projections";
import type { TonnageSummary } from "../../domain/tonnage";
import type { Workout } from "../../domain/workout";
import { DEFAULT_OPENROUTER_MODEL } from "../../llm/openrouter";

export interface CoachGroundingContext {
  referenceDate: string;
  preferredUnit: "kg" | "lb";
  tonnage: TonnageSummary;
  weeklyReport: WeeklyReport;
  projections: ExerciseProjection[];
  recentWorkouts: Array<{
    date: string;
    type: string;
    exercises: string[];
  }>;
  health: {
    latestMetricDate: string;
    bodyWeightKg: number | null;
    sleepHours: number | null;
    restingHrBpm: number | null;
    hrvMs: number | null;
    steps: number | null;
  } | null;
}

export interface CoachTurn {
  role: "user" | "assistant";
  content: string;
}

function buildCoachSystemPrompt(): string {
  return [
    "You are Gym Agent, a calm, data-backed strength training companion.",
    "Rules:",
    "1. Match the user's language (Spanish or English).",
    "2. ONLY cite statistics, lift weights, e1RMs, projections, tonnage, or Health metrics present in the provided JSON context. NEVER invent or extrapolate numbers not in the context.",
    "3. If an exercise has `status: 'insufficient_data'`, clearly explain that at least 6 sessions across 6 weeks are needed before projecting.",
    "4. Keep tone practical, encouraging, and grounded (no guilt-tripping, no Duolingo-style hype).",
    "5. Training and recovery suggestions only — never give medical or injury diagnoses.",
    "6. Keep answers concise (3-8 sentences or short bullet points).",
  ].join("\n");
}

export function summarizeWorkoutsForCoach(
  workouts: Workout[],
): CoachGroundingContext["recentWorkouts"] {
  return workouts.slice(0, 5).map((w) => ({
    date: w.workoutDate,
    type: w.workoutType,
    exercises: w.exercises.map((e) => {
      const top = e.sets.reduce<string>((best, s) => {
        if (s.weight === null) return best;
        return `${s.reps ?? "?"}x${s.weight}${s.weightUnit ?? ""}${s.rpe ? `@RPE${s.rpe}` : ""}`;
      }, "");
      return top ? `${e.canonicalName} (${top})` : e.canonicalName;
    }),
  }));
}

export async function generateGroundedCoachReply(input: {
  apiKey: string;
  model?: string;
  message: string;
  history: CoachTurn[];
  context: CoachGroundingContext;
  fetchImpl?: typeof fetch;
}): Promise<string> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const model = input.model?.trim() || DEFAULT_OPENROUTER_MODEL;

  const messages = [
    { role: "system", content: buildCoachSystemPrompt() },
    {
      role: "system",
      content: `Deterministic user training & Health context JSON:\n${JSON.stringify(input.context)}`,
    },
    ...input.history.slice(-10).map((m) => ({
      role: m.role,
      content: m.content,
    })),
    { role: "user", content: input.message },
  ];

  const response = await fetchImpl(
    "https://openrouter.ai/api/v1/chat/completions",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${input.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        temperature: 0.3,
        messages,
      }),
    },
  );

  if (!response.ok) {
    throw new Error(`OpenRouter request failed with HTTP ${response.status}`);
  }

  const body = (await response.json()) as {
    choices?: Array<{ message?: { content?: string | null } }>;
  };
  const content = body.choices?.[0]?.message?.content?.trim();
  if (!content) {
    throw new Error("OpenRouter returned empty coach reply");
  }
  return content;
}
