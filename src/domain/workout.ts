export type WeightUnit = "kg" | "lb";

export type WorkoutSource = "api" | "telegram";

export interface WorkoutSet {
  id: string;
  setNumber: number;
  reps: number | null;
  weight: number | null;
  weightUnit: WeightUnit | null;
  rpe?: number | null;
  notes: string | null;
}

export interface WorkoutExercise {
  id: string;
  exerciseId: string;
  canonicalName: string;
  muscleGroup: string | null;
  equipment: string | null;
  position: number;
  sets: WorkoutSet[];
}

export interface Workout {
  id: string;
  workoutDate: string;
  workoutType: string;
  notes: string | null;
  source: WorkoutSource;
  createdAt: string;
  updatedAt: string;
  exercises: WorkoutExercise[];
}

export interface WorkoutSetInput {
  reps?: number | null;
  weight?: number | null;
  weightUnit?: WeightUnit | null;
  rpe?: number | null;
  notes?: string | null;
}

export interface WorkoutExerciseInput {
  name: string;
  muscleGroup?: string | null;
  equipment?: string | null;
  sets: WorkoutSetInput[];
}

export interface CreateWorkoutInput {
  workoutDate: string;
  workoutType: string;
  notes?: string | null;
  source?: WorkoutSource;
  exercises: WorkoutExerciseInput[];
}
