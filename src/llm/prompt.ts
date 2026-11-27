export const EXTRACTION_PROMPT_VERSION = "v1";

export function buildExtractionSystemPrompt(): string {
  return [
    "You are a strict workout log extractor. Convert a user's gym message into JSON.",
    "",
    "Output ONLY a single JSON object with this exact shape:",
    "{",
    '  "status": "extracted" | "needs_clarification" | "not_a_workout",',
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
    "Rules:",
    "1. NEVER invent reps, weight, weightUnit, or workoutDate. Use null when unknown.",
    "2. If weightUnit is set, weight MUST be a non-null number. If weight has no unit, set weightUnit to null.",
    "3. Only set workoutDate if the message explicitly mentions a date or relative day (e.g. 'today', 'yesterday', 'Nov 20'). Otherwise set workoutDate to null.",
    "4. Expand shorthand like '3x10 40kg' into 3 separate set objects. Preserve heterogeneous sets like '10/8/6' or different weights per set.",
    "5. Distinguish per-dumbbell vs combined weight: e.g. '15kg each' or '15kg db' -> weight: 15, weightUnit: 'kg', notes: 'each hand'; '30kg total' -> notes: 'total'.",
    "6. Normalize typos and common gym aliases into clean canonical exercise names (e.g. 'bb bench' / 'bench pres' -> 'Bench Press', 'ohp' -> 'Overhead Press', 'rdl' -> 'Romanian Deadlift', 'lat pulldwon' -> 'Lat Pulldown').",
    "7. If the message is not a workout log (e.g. greeting or unrelated chat), return status 'not_a_workout' and workout: null.",
    "8. If the message looks like a workout but is too ambiguous or missing key details, return status 'needs_clarification', low confidence, and a short clarificationQuestion.",
  ].join("\n");
}

export function buildExtractionUserPrompt(
  messageText: string,
  messageDate: string,
): string {
  return `Message date (YYYY-MM-DD): ${messageDate}\nMessage:\n${messageText}`;
}
