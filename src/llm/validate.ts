import { z } from "zod";
import type { WorkoutExtractionResult } from "../domain/extraction";

export const MIN_EXTRACTION_CONFIDENCE = 0.6;

function nullableText(max: number) {
  return z
    .union([z.string(), z.null()])
    .optional()
    .transform((val) => {
      if (typeof val !== "string") return null;
      const trimmed = val.trim();
      return trimmed.length > 0 ? trimmed : null;
    })
    .pipe(z.string().max(max).nullable());
}

const nullableDate = z
  .union([z.string(), z.null()])
  .optional()
  .transform((val) => {
    if (typeof val !== "string") return null;
    const trimmed = val.trim();
    return trimmed.length > 0 ? trimmed : null;
  })
  .pipe(z.iso.date().nullable());

const extractedSetSchema = z
  .object({
    reps: z.number().int().min(0).max(100_000).nullable().optional().transform((v) => v ?? null),
    weight: z.number().min(0).max(1_000_000).nullable().optional().transform((v) => v ?? null),
    weightUnit: z.enum(["kg", "lb"]).nullable().optional().transform((v) => v ?? null),
    rpe: z.number().min(1).max(10).nullable().optional(),
    notes: nullableText(500),
  })
  .transform((s) => {
    const { rpe, ...rest } = s;
    return rpe != null ? { ...rest, rpe } : rest;
  });

const normalizedSetSchema = extractedSetSchema.superRefine((set, ctx) => {
  if (set.weightUnit !== null && set.weight === null) {
    ctx.addIssue({
      code: "custom",
      path: ["weight"],
      message: "weight is required when weightUnit is set.",
    });
  }
});

const extractedExerciseSchema = z.object({
  name: z.string().trim().min(1).max(200),
  muscleGroup: nullableText(100),
  equipment: nullableText(100),
  sets: z.array(normalizedSetSchema).max(100),
});

const extractedWorkoutSchema = z.object({
  workoutDate: nullableDate,
  workoutType: nullableText(100),
  notes: nullableText(2000),
  exercises: z.array(extractedExerciseSchema).max(50),
});

const workoutQuerySchema = z.object({
  type: z.enum([
    "workouts_by_date",
    "last_session",
    "heaviest_lift",
    "weekly_sets",
  ]),
  exerciseName: nullableText(200),
  workoutType: nullableText(100),
  fromDate: nullableDate,
  toDate: nullableDate,
});

export const extractionResultSchema = z.object({
  status: z.enum(["extracted", "needs_clarification", "not_a_workout"]),
  action: z
    .enum(["create", "append", "update", "delete", "query"])
    .optional()
    .default("create"),
  confidence: z.number().min(0).max(1),
  workout: extractedWorkoutSchema.nullable().optional().transform((v) => v ?? null),
  query: workoutQuerySchema.nullable().optional().transform((v) => v ?? null),
  clarificationQuestion: nullableText(500),
});

function stripMarkdownCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match?.[1] ? match[1].trim() : trimmed;
}

/** Parses and validates raw LLM text output into a typed extraction result. */
export function parseExtractionResult(rawText: string): WorkoutExtractionResult {
  const cleaned = stripMarkdownCodeFence(rawText);
  const json: unknown = JSON.parse(cleaned);
  return extractionResultSchema.parse(json);
}
