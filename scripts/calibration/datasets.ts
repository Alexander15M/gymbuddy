import type { RawSetLog } from "./models";

const KG_PER_LB = 0.45359237;

/** Split a CSV line handling double-quoted fields and escaped "" quotes. */
function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  let cur = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if ((ch === "," || ch === ";") && !inQuotes) {
      fields.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  fields.push(cur.trim());
  return fields;
}

const MONTHS: Record<string, string> = {
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  oct: "10",
  nov: "11",
  dec: "12",
};

/** Parse ISO (`2025-07-13`) or Hevy (`13 Jul 2025, 10:56`) dates into `YYYY-MM-DD`. */
export function parseFlexibleDate(raw: string): string | null {
  const isoMatch = /(\d{4}-\d{2}-\d{2})/.exec(raw);
  if (isoMatch?.[1]) return isoMatch[1];

  const hevyMatch = /(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})/.exec(raw);
  if (hevyMatch) {
    const day = hevyMatch[1]!.padStart(2, "0");
    const month = MONTHS[hevyMatch[2]!.toLowerCase()];
    const year = hevyMatch[3]!;
    if (month) return `${year}-${month}-${day}`;
  }

  return null;
}

/**
 * Parse a Strong App / Hevy / Kaggle strength-log CSV into normalized RawSetLog rows.
 * Auto-detects header names (Date, Exercise Name, Weight, Reps, Set Order, RPE, Weight Unit).
 */
export function parseStrengthCsv(
  csvText: string,
  defaultUnit: "kg" | "lb" = "lb",
): RawSetLog[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const headers = splitCsvLine(lines[0]!).map((h) => h.toLowerCase());
  const col = (candidates: string[]) =>
    headers.findIndex((h) => candidates.some((c) => h.includes(c)));

  const dateIdx = col(["date", "start_time"]);
  const exerciseIdx = col(["exercise name", "exercise_title", "exercise"]);
  const weightIdx = col(["weight"]);
  const repsIdx = col(["reps"]);
  const setOrderIdx = col(["set order", "set_type", "set_index"]);
  const rpeIdx = col(["rpe"]);
  const unitIdx = col(["weight unit", "unit"]);

  if (dateIdx < 0 || exerciseIdx < 0 || weightIdx < 0 || repsIdx < 0) {
    throw new Error(
      `CSV missing required columns (found headers: ${headers.join(", ")})`,
    );
  }

  const rows: RawSetLog[] = [];
  for (let i = 1; i < lines.length; i++) {
    const fields = splitCsvLine(lines[i]!);
    const rawDate = fields[dateIdx] ?? "";
    const parsedDate = parseFlexibleDate(rawDate);
    if (!parsedDate) continue;

    const exercise = (fields[exerciseIdx] ?? "").trim();
    const rawWeight = Number(fields[weightIdx] ?? "");
    const rawReps = Number(fields[repsIdx] ?? "");
    if (!exercise || !Number.isFinite(rawWeight) || !Number.isFinite(rawReps)) {
      continue;
    }
    if (rawWeight <= 0 || rawReps <= 0) continue;

    const unitRaw = (unitIdx >= 0 ? fields[unitIdx] : "")?.toLowerCase() ?? "";
    const isLb =
      unitRaw.includes("lb") ||
      (!unitRaw.includes("kg") &&
        (headers[weightIdx]?.includes("lb") || defaultUnit === "lb"));
    const weightKg = isLb ? rawWeight * KG_PER_LB : rawWeight;

    const setOrder = (setOrderIdx >= 0 ? fields[setOrderIdx] : "")?.toUpperCase() ?? "";
    const isWarmup = setOrder === "W" || setOrder.includes("WARM");

    const rpeVal = rpeIdx >= 0 ? Number(fields[rpeIdx] ?? "") : NaN;
    const rpe = Number.isFinite(rpeVal) && rpeVal >= 5 && rpeVal <= 10 ? rpeVal : null;

    rows.push({
      date: parsedDate,
      exercise,
      weightKg,
      reps: Math.round(rawReps),
      isWarmup,
      rpe,
    });
  }

  return rows;
}

/** Seeded PRNG (mulberry32) so synthetic ablations are 100% reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function addDaysIso(startIso: string, days: number): string {
  const d = new Date(`${startIso}T00:00:00.000Z`);
  return new Date(d.getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

/** Generate 5 realistic 28-week synthetic lifter archetypes (2 sessions/week each). */
export function generateSyntheticBenchmark(): RawSetLog[] {
  const rand = mulberry32(20261202);
  const gauss = () => (rand() + rand() + rand() - 1.5) * 1.15;
  const start = "2026-01-05";
  const rows: RawSetLog[] = [];

  const pushSession = (
    date: string,
    exercise: string,
    trueE1rm: number,
    reps: number,
    extraHighRepNoise = false,
  ) => {
    // Invert Epley to realistic working weight rounded to 1.25 kg.
    const rawWeight = trueE1rm / (1 + reps / 30);
    const weightKg = Math.max(10, Math.round(rawWeight / 1.25) * 1.25);

    // Warmup set
    rows.push({
      date,
      exercise,
      weightKg: Math.round((weightKg * 0.55) / 2.5) * 2.5,
      reps: 8,
      isWarmup: true,
    });

    // 3 working sets
    for (let s = 0; s < 3; s++) {
      rows.push({
        date,
        exercise,
        weightKg,
        reps: Math.max(1, reps - (s === 2 && rand() > 0.65 ? 1 : 0)),
        isWarmup: false,
      });
    }

    if (extraHighRepNoise && rand() > 0.4) {
      // Back-off high-rep pump set (16-20 reps) that inflates uncapped e1RM.
      const pumpReps = 16 + Math.floor(rand() * 5);
      const pumpWeight = Math.round((trueE1rm * 0.62) / 2.5) * 2.5;
      rows.push({
        date,
        exercise,
        weightKg: pumpWeight,
        reps: pumpReps,
        isWarmup: false,
      });
    }
  };

  for (let week = 0; week < 28; week++) {
    for (const dayOffset of [0, 3]) {
      const date = addDaysIso(start, week * 7 + dayOffset);

      // 1. Beginner linear progression (tapering asymptotically from 60 -> 105 kg)
      const begE1rm = 60 + 48 * (1 - Math.exp(-week / 14)) + gauss() * 1.5;
      pushSession(date, "Bench Press (Beginner)", begE1rm, 5);

      // 2. Intermediate slow progression (100 -> 114 kg over 28w)
      const intE1rm = 100 + 0.52 * week + gauss() * 1.8;
      pushSession(date, "Squat (Intermediate)", intE1rm, 6);

      // 3. Plateau + deload cycle (stalled at ~140 kg with 10% deload every 6th week)
      const isDeload = week % 6 === 5;
      const platBase = 140 + 0.1 * week + gauss() * 1.5;
      pushSession(
        date,
        "Deadlift (Plateau+Deload)",
        isDeload ? platBase * 0.88 : platBase,
        5,
      );

      // 4. Inconsistent lifter with a 3-week layoff (weeks 12-14 skipped, detrains 4%)
      if (week < 12 || week > 14) {
        const afterGap = week > 14;
        const gapE1rm =
          80 +
          (afterGap ? 7 + 0.45 * (week - 15) : 0.9 * week) +
          gauss() * 1.6;
        pushSession(date, "Overhead Press (Gap)", gapE1rm, 6);
      }

      // 5. High-rep noise lifter (heavy 5s mixed with 16-20 rep pump sets)
      const noiseE1rm = 90 + 0.65 * week + gauss() * 1.6;
      pushSession(date, "Barbell Row (HighRepNoise)", noiseE1rm, 6, true);
    }
  }

  return rows;
}
