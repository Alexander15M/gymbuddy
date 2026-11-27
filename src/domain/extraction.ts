import type { WeightUnit } from "./workout";

export type ExtractionStatus =
  | "extracted"
  | "needs_clarification"
  | "not_a_workout";

export interface ExtractedSet {
  reps: number | null;
  weight: number | null;
  weightUnit: WeightUnit | null;
  notes: string | null;
}

export interface ExtractedExercise {
  name: string;
  muscleGroup: string | null;
  equipment: string | null;
  sets: ExtractedSet[];
}

export interface ExtractedWorkout {
  workoutDate: string | null;
  workoutType: string | null;
  notes: string | null;
  exercises: ExtractedExercise[];
}

export interface WorkoutExtractionResult {
  status: ExtractionStatus;
  confidence: number;
  workout: ExtractedWorkout | null;
  clarificationQuestion: string | null;
}

export interface ExtractWorkoutContext {
  messageText: string;
  messageDate: string;
}

export interface WorkoutExtractor {
  extract(ctx: ExtractWorkoutContext): Promise<WorkoutExtractionResult>;
}
