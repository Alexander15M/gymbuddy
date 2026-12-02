import { convertWeight } from "./tonnage";
import type { WeightUnit, Workout } from "./workout";

export const PROJECTION_MIN_SESSIONS = 6;
export const PROJECTION_MIN_SPAN_DAYS = 42; // 6 weeks
export const PROJECTION_REP_CAP = 10;
const DAMPING_PHI = 0.72;

export interface HorizonForecast {
  horizonWeeks: 4 | 8 | 12;
  e1rm: { low: number; mid: number; high: number };
  workingWeight: { low: number; mid: number; high: number };
}

export interface ExerciseProjection {
  exerciseName: string;
  unit: WeightUnit;
  targetReps: number;
  sessionsLogged: number;
  spanDays: number;
  latestDate: string;
  previousWindowE1rm: number | null;
  currentWindowE1rm: number | null;
  relativeStrengthBw: number | null;
  status: "ready" | "insufficient_data";
  horizons: HorizonForecast[];
}

interface SessionPoint {
  date: string;
  dayIndex: number;
  topE1rm: number;
}

function isoDateToDays(isoDate: string): number {
  return Math.floor(new Date(`${isoDate}T00:00:00.000Z`).getTime() / 86_400_000);
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** Calibrated Brzycki e1RM (exact at 1 rep, capped at 10 effective reps). */
export function brzyckiE1rm(weight: number, reps: number): number {
  if (reps <= 1) return weight;
  const denom = Math.max(37 - reps, 1);
  return weight * (36 / denom);
}

/** Invert Brzycki e1RM to working weight at `targetReps`. */
export function workingWeightFromE1rm(e1rm: number, targetReps: number): number {
  if (targetReps <= 1) return e1rm;
  return e1rm * ((37 - targetReps) / 36);
}

function median(nums: number[]): number {
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1]! + sorted[mid]!) / 2
    : sorted[mid]!;
}

function modeReps(repsList: number[]): number {
  if (repsList.length === 0) return 5;
  const counts = new Map<number, number>();
  for (const r of repsList) {
    counts.set(r, (counts.get(r) ?? 0) + 1);
  }
  let best = repsList[0]!;
  let bestCount = 0;
  for (const [r, c] of counts.entries()) {
    if (c > bestCount) {
      best = r;
      bestCount = c;
    }
  }
  return Math.min(Math.max(best, 1), PROJECTION_REP_CAP);
}

function dampedSum(phi: number, horizonWeeks: number): number {
  let total = 0;
  for (let k = 1; k <= horizonWeeks; k++) {
    total += Math.pow(phi, k);
  }
  return total;
}

function fitShrunkRobust(history: SessionPoint[]): {
  level: number;
  weeklySlope: number;
  residualStd: number;
} {
  let level = history[0]!.topE1rm;
  for (let i = 1; i < history.length; i++) {
    level = 0.45 * history[i]!.topE1rm + 0.55 * level;
  }

  const slopes: number[] = [];
  for (let i = 0; i < history.length; i++) {
    for (let j = i + 1; j < history.length; j++) {
      const dtWeeks = (history[j]!.dayIndex - history[i]!.dayIndex) / 7;
      if (dtWeeks >= 1) {
        slopes.push((history[j]!.topE1rm - history[i]!.topE1rm) / dtWeeks);
      }
    }
  }

  let weeklySlope = 0;
  if (slopes.length > 0) {
    const rawSlope = median(slopes);
    const shrink = history.length / (history.length + 8);
    const maxUp = Math.max(level * 0.0085, 0.5);
    const maxDown = -Math.max(level * 0.0035, 0.25);
    weeklySlope = Math.max(maxDown, Math.min(maxUp, rawSlope * shrink));
  }

  const lastDay = history[history.length - 1]!.dayIndex;
  let sumSq = 0;
  for (const p of history) {
    const weeksBack = (lastDay - p.dayIndex) / 7;
    const fitted = level - weeklySlope * weeksBack;
    const err = p.topE1rm - fitted;
    sumSq += err * err;
  }
  const rawStd =
    history.length >= 3
      ? Math.sqrt(sumSq / Math.max(history.length - 2, 1))
      : level * 0.03;
  const residualStd = Math.max(rawStd, level * 0.015, 1.0);

  return { level, weeklySlope, residualStd };
}

/**
 * Compute deterministic lift projections per exercise using Stage 11 calibrated
 * M4_shrunk_robust + Brzycki (<= 10 effective reps) + 6w/6-session gate.
 */
export function computeExerciseProjections(
  workouts: Workout[],
  targetUnit: WeightUnit,
  referenceDate: string,
  bodyWeightKg: number | null = null,
): ExerciseProjection[] {
  const refDays = isoDateToDays(referenceDate);
  const bwInTargetUnit =
    bodyWeightKg && bodyWeightKg > 0
      ? convertWeight(bodyWeightKg, "kg", targetUnit)
      : null;

  const byExercise = new Map<
    string,
    {
      sessions: Map<string, number>;
      repsSeen: number[];
    }
  >();

  for (const w of workouts) {
    for (const ex of w.exercises) {
      const entry = byExercise.get(ex.canonicalName) ?? {
        sessions: new Map<string, number>(),
        repsSeen: [],
      };

      for (const s of ex.sets) {
        if (s.weight === null || s.weight <= 0 || s.reps === null || s.reps <= 0) {
          continue;
        }
        const rir =
          s.rpe != null && s.rpe >= 5 && s.rpe <= 10
            ? Math.max(0, 10 - s.rpe)
            : 0;
        const effectiveReps = s.reps + rir;
        if (effectiveReps > PROJECTION_REP_CAP) continue;

        const normalizedWeight = convertWeight(
          s.weight,
          s.weightUnit,
          targetUnit,
        );
        const est = brzyckiE1rm(normalizedWeight, effectiveReps);
        const prevTop = entry.sessions.get(w.workoutDate) ?? 0;
        if (est > prevTop) entry.sessions.set(w.workoutDate, est);
        entry.repsSeen.push(s.reps);
      }

      if (entry.sessions.size > 0) {
        byExercise.set(ex.canonicalName, entry);
      }
    }
  }

  const projections: ExerciseProjection[] = [];

  for (const [exerciseName, data] of byExercise.entries()) {
    const dates = [...data.sessions.keys()].sort();
    const firstAbs = isoDateToDays(dates[0]!);
    const series: SessionPoint[] = dates.map((d) => ({
      date: d,
      dayIndex: isoDateToDays(d) - firstAbs,
      topE1rm: data.sessions.get(d)!,
    }));

    const spanDays = series[series.length - 1]!.dayIndex;
    const latestDate = dates[dates.length - 1]!;
    const targetReps = modeReps(data.repsSeen);

    let currentWindowE1rm: number | null = null;
    let previousWindowE1rm: number | null = null;
    for (const p of series) {
      const ageDays = refDays - isoDateToDays(p.date);
      if (ageDays >= 0 && ageDays <= 28) {
        if (currentWindowE1rm === null || p.topE1rm > currentWindowE1rm) {
          currentWindowE1rm = p.topE1rm;
        }
      } else if (ageDays > 28 && ageDays <= 56) {
        if (previousWindowE1rm === null || p.topE1rm > previousWindowE1rm) {
          previousWindowE1rm = p.topE1rm;
        }
      }
    }

    const latestE1rm = series[series.length - 1]!.topE1rm;
    const relativeStrengthBw = bwInTargetUnit
      ? Math.round(((currentWindowE1rm ?? latestE1rm) / bwInTargetUnit) * 100) /
        100
      : null;

    const ready =
      series.length >= PROJECTION_MIN_SESSIONS &&
      spanDays >= PROJECTION_MIN_SPAN_DAYS - 3;

    const horizons: HorizonForecast[] = [];
    if (ready) {
      // Use up to last 12 weeks (or all points if sparse) for recent trend fit
      const lookbackStart = series[series.length - 1]!.dayIndex - 84;
      const recent = series.filter((p) => p.dayIndex >= lookbackStart);
      const history = recent.length >= 4 ? recent : series;
      const { level, weeklySlope, residualStd } = fitShrunkRobust(history);

      for (const horizonWeeks of [4, 8, 12] as const) {
        const mid = Math.max(
          0,
          level + weeklySlope * dampedSum(DAMPING_PHI, horizonWeeks),
        );
        const halfWidth = 1.28 * residualStd * Math.sqrt(horizonWeeks / 2);
        const low = Math.max(0, mid - halfWidth);
        const high = mid + halfWidth;

        horizons.push({
          horizonWeeks,
          e1rm: {
            low: round1(low),
            mid: round1(mid),
            high: round1(high),
          },
          workingWeight: {
            low: round1(workingWeightFromE1rm(low, targetReps)),
            mid: round1(workingWeightFromE1rm(mid, targetReps)),
            high: round1(workingWeightFromE1rm(high, targetReps)),
          },
        });
      }
    }

    projections.push({
      exerciseName,
      unit: targetUnit,
      targetReps,
      sessionsLogged: series.length,
      spanDays,
      latestDate,
      previousWindowE1rm:
        previousWindowE1rm !== null ? round1(previousWindowE1rm) : null,
      currentWindowE1rm:
        currentWindowE1rm !== null
          ? round1(currentWindowE1rm)
          : round1(latestE1rm),
      relativeStrengthBw,
      status: ready ? "ready" : "insufficient_data",
      horizons,
    });
  }

  return projections.sort(
    (a, b) =>
      (a.status === b.status ? 0 : a.status === "ready" ? -1 : 1) ||
      b.sessionsLogged - a.sessionsLogged ||
      a.exerciseName.localeCompare(b.exerciseName),
  );
}
