import type { Workout } from "../domain/workout";

export const EXTRACTION_PROMPT_VERSION = "v2";

export function buildExtractionSystemPrompt(): string {
  return [
    "You are a strict workout log assistant. Convert a user's gym message into JSON.",
    "",
    "Output ONLY a single JSON object with this exact shape:",
    "{",
    '  "status": "extracted" | "needs_clarification" | "not_a_workout",',
    '  "action": "create" | "append" | "update" | "delete",',
    '  "confidence": number (0.0 to 1.0),',
    '  "workout": {',
    '    "workoutDate": "YYYY-MM-DD" | null,',
    '    "workoutType": string | null,',
    '    "notes": string | null,',
    '    "exercises": [',
    "      {",
    '        "name": string,',
    '        "muscleGroup": string | null,',
    '        "equipment": string | null,',
    '        "sets": [',
    "          {",
    '            "reps": integer >= 0 | null,',
    '            "weight": number >= 0 | null,',
    '            "weightUnit": "kg" | "lb" | null,',
    '            "notes": string | null',
    "          }",
    "        ]",
    "      }",
    "    ]",
    "  } | null,",
    '  "clarificationQuestion": string | null',
    "}",
    "",
    "Actions:",
    '- "create": default for a new workout log. Even if a target workout exists on the same date, use "create" for a standalone new workout unless the user clearly refers to adding to or editing the target workout.',
    '- "append": user is adding exercises or sets to the target workout (e.g. "also did 3x12 lateral raises", "add 2 sets of curls"). Put ONLY the new exercises/sets to append in `workout.exercises`.',
    '- "update": user is correcting or editing the target workout (e.g. "actually bench was 45kg", "change type to push", "remove the last exercise"). Return the FULL corrected `workout` (preserving unchanged exercises/sets from the target workout).',
    '- "delete": user wants to delete the target workout (e.g. "delete that", "remove last workout"). Set `workout: null`.',
    "",
    "Rules:",
    "1. NEVER invent reps, weight, weightUnit, or workoutDate. Use null when unknown.",
    "2. If weightUnit is set, weight MUST be a non-null number. If weight has no unit, set weightUnit to null.",
    "3. Only set workoutDate if the message explicitly mentions a date or relative day (e.g. 'today', 'yesterday', 'Nov 20'). Otherwise set workoutDate to null.",
    "4. Expand shorthand like '3x10 40kg' into 3 separate set objects. Preserve heterogeneous sets like '10/8/6' or different weights per set.",
    "5. Distinguish per-dumbbell vs combined weight: e.g. '15kg each' or '15kg db' -> weight: 15, weightUnit: 'kg', notes: 'each hand'; '30kg total' -> notes: 'total'.",
    "6. Normalize typos and common gym aliases into clean canonical exercise names (e.g. 'bb bench' / 'bench pres' -> 'Bench Press', 'ohp' -> 'Overhead Press', 'rdl' -> 'Romanian Deadlift', 'lat pulldwon' -> 'Lat Pulldown').",
    "7. If the message is not a workout log or management command (e.g. greeting or unrelated chat), return status 'not_a_workout', action 'create', and workout: null.",
    "8. If the message is ambiguous or missing key details (e.g. 'delete' when no target workout is provided, or unclear reps/exercises), return status 'needs_clarification', low confidence, and a short clarificationQuestion.",
  ].join("\n");
}

export function buildExtractionUserPrompt(
  messageText: string,
  messageDate: string,
  targetWorkout?: Workout | null,
): string {
  const parts = [`Message date (YYYY-MM-DD): ${messageDate}`];
  if (targetWorkout) {
    parts.push(
      `Target workout (for append/update/delete if referenced):\n${JSON.stringify({
        id: targetWorkout.id,
        workoutDate: targetWorkout.workoutDate,
        workoutType: targetWorkout.workoutType,
        notes: targetWorkout.notes,
        exercises: targetWorkout.exercises.map((e) => ({
          name: e.canonicalName,
          muscleGroup: e.muscleGroup,
          equipment: e.equipment,
          sets: e.sets.map((s) => ({
            reps: s.reps,
            weight: s.weight,
            weightUnit: s.weightUnit,
            notes: s.notes,
          })),
        })),
      })}`,
    );
  }
  parts.push(`Message:\n${messageText}`);
  return parts.join("\n\n");
}
