import type {
  AnalyticsQueryResult,
  WeeklyReport,
  WorkoutQuery,
} from "./analytics";
import type { WeightUnit, Workout } from "./workout";

export type ExtractionStatus =
  | "extracted"
  | "needs_clarification"
  | "not_a_workout";

export type ExtractionAction =
  | "create"
  | "append"
  | "update"
  | "delete"
  | "query";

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
  action?: ExtractionAction;
  confidence: number;
  workout: ExtractedWorkout | null;
  query?: WorkoutQuery | null;
  clarificationQuestion: string | null;
}

export interface ExtractWorkoutContext {
  messageText: string;
  messageDate: string;
  targetWorkout?: Workout | null;
}

export interface PhraseQueryAnswerContext {
  question: string;
  result: AnalyticsQueryResult;
}

export interface WorkoutExtractor {
  extract(ctx: ExtractWorkoutContext): Promise<WorkoutExtractionResult>;
  phraseQueryAnswer?(ctx: PhraseQueryAnswerContext): Promise<string>;
  phraseWeeklySummary?(report: WeeklyReport): Promise<string>;
}
