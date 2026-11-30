import type { WeightUnit, Workout, WorkoutSet } from "./workout";

export type WorkoutQueryType =
  | "workouts_by_date"
  | "last_session"
  | "heaviest_lift"
  | "weekly_sets";

export interface WorkoutQuery {
  type: WorkoutQueryType;
  exerciseName: string | null;
  workoutType: string | null;
  fromDate: string | null;
  toDate: string | null;
}

export interface LastExerciseSession {
  workoutId: string;
  workoutDate: string;
  workoutType: string;
  canonicalName: string;
  sets: WorkoutSet[];
}

export interface HeaviestLiftRecord {
  workoutId: string;
  workoutDate: string;
  canonicalName: string;
  weight: number;
  weightUnit: WeightUnit | null;
  reps: number | null;
  notes: string | null;
}

export interface WeeklySetsByExercise {
  canonicalName: string;
  muscleGroup: string | null;
  sets: number;
  totalReps: number;
}

export interface MuscleGroupSets {
  muscleGroup: string;
  sets: number;
}

export interface WeeklySetsSummary {
  fromDate: string;
  toDate: string;
  workoutCount: number;
  totalSets: number;
  byExercise: WeeklySetsByExercise[];
  byMuscleGroup: MuscleGroupSets[];
}

export interface WeeklyReport {
  currentWeek: WeeklySetsSummary;
  previousWeek: {
    fromDate: string;
    toDate: string;
    workoutCount: number;
    totalSets: number;
    byMuscleGroup: MuscleGroupSets[];
  };
}

export type AnalyticsQueryResult =
  | {
      type: "workouts_by_date";
      fromDate: string;
      toDate: string;
      workouts: Workout[];
    }
  | {
      type: "last_session";
      workout: Workout | null;
      exerciseSession: LastExerciseSession | null;
    }
  | {
      type: "heaviest_lift";
      exerciseName: string | null;
      records: HeaviestLiftRecord[];
    }
  | {
      type: "weekly_sets";
      summary: WeeklySetsSummary;
    };
