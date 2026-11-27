import { z } from "zod";
import type { WorkoutExtractionResult } from "../domain/extraction";

export const MIN_EXTRACTION_CONFIDENCE = 0.6;

const extractedSetSchema = z.object({
  reps: z.number().int().min(0).max(100_000).nullable(),
  weight: z.number().min(0).max(1_000_000).nullable(),
  weightUnit: z.enum(["kg", "lb"]).nullable(),
  notes: z.string().trim().min(1).max(500).nullable(),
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
  muscleGroup: z.string().trim().min(1).max(100).nullable(),
  equipment: z.string().trim().min(1).max(100).nullable(),
  sets: z.array(normalizedSetSchema).max(100),
});

const extractedWorkoutSchema = z.object({
  workoutDate: z.iso.date().nullable(),
  workoutType: z.string().trim().min(1).max(100).nullable(),
  notes: z.string().trim().min(1).max(2000).nullable(),
  exercises: z.array(extractedExerciseSchema).max(50),
});

export const extractionResultSchema = z.object({
  status: z.enum(["extracted", "needs_clarification", "not_a_workout"]),
  confidence: z.number().min(0).max(1),
  workout: extractedWorkoutSchema.nullable(),
  clarificationQuestion: z.string().trim().min(1).max(500).nullable(),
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
