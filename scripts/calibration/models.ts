export type E1rmFormula = "epley" | "brzycki" | "blended";

export interface RawSetLog {
  date: string; // YYYY-MM-DD
  exercise: string;
  weightKg: number;
  reps: number;
  isWarmup?: boolean;
  rpe?: number | null;
}

export interface SessionPoint {
  date: string;
  dayIndex: number; // days since first session of this exercise
  topE1rm: number;
  tonnageKg: number;
  workingSets: number;
}

export interface ForecastOutput {
  mid: number;
  low: number;
  high: number;
  weeklySlope: number;
}

export type ModelName =
  | "M0_naive"
  | "M1_ols"
  | "M2_holt_075"
  | "M2_holt_085"
  | "M2_holt_092"
  | "M3_damped_gap_vol"
  | "M4_shrunk_robust"
  | "M5_ewma_level";

export function epleyE1rm(weightKg: number, reps: number): number {
  if (reps <= 1) return weightKg;
  return weightKg * (1 + reps / 30);
}

export function brzyckiE1rm(weightKg: number, reps: number): number {
  if (reps <= 1) return weightKg;
  const denom = Math.max(37 - reps, 1);
  return weightKg * (36 / denom);
}

export function computeE1rm(
  weightKg: number,
  reps: number,
  formula: E1rmFormula,
): number {
  switch (formula) {
    case "epley":
      return epleyE1rm(weightKg, reps);
    case "brzycki":
      return brzyckiE1rm(weightKg, reps);
    case "blended":
      return 0.5 * (epleyE1rm(weightKg, reps) + brzyckiE1rm(weightKg, reps));
  }
}

function isoDateToDays(isoDate: string): number {
  return Math.floor(new Date(`${isoDate}T00:00:00.000Z`).getTime() / 86_400_000);
}

/** Aggregate raw set rows into per-session top e1RM & tonnage points for one exercise. */
export function buildSessionSeries(
  sets: RawSetLog[],
  options: {
    formula: E1rmFormula;
    repCap: number | null;
    excludeWarmups?: boolean;
    useRpe?: boolean;
  },
): SessionPoint[] {
  const byDate = new Map<
    string,
    { topE1rm: number; tonnageKg: number; workingSets: number }
  >();

  for (const s of sets) {
    if (options.excludeWarmups && s.isWarmup) continue;
    if (s.weightKg <= 0 || s.reps <= 0) continue;

    const rir =
      options.useRpe && s.rpe != null && s.rpe >= 5 && s.rpe <= 10
        ? Math.max(0, 10 - s.rpe)
        : 0;
    const effectiveReps = s.reps + rir;

    const entry = byDate.get(s.date) ?? {
      topE1rm: 0,
      tonnageKg: 0,
      workingSets: 0,
    };
    entry.tonnageKg += s.weightKg * s.reps;
    entry.workingSets += 1;

    if (options.repCap === null || effectiveReps <= options.repCap) {
      const est = computeE1rm(s.weightKg, effectiveReps, options.formula);
      if (est > entry.topE1rm) entry.topE1rm = est;
    }

    byDate.set(s.date, entry);
  }

  const sortedDates = [...byDate.keys()].sort();
  const points: SessionPoint[] = [];
  let firstDay: number | null = null;

  for (const date of sortedDates) {
    const entry = byDate.get(date)!;
    if (entry.topE1rm <= 0) continue;
    const absDay = isoDateToDays(date);
    if (firstDay === null) firstDay = absDay;
    points.push({
      date,
      dayIndex: absDay - firstDay,
      topE1rm: entry.topE1rm,
      tonnageKg: entry.tonnageKg,
      workingSets: entry.workingSets,
    });
  }

  return points;
}

function estimateResidualStd(
  history: SessionPoint[],
  level: number,
  weeklySlope: number,
): number {
  if (history.length < 3) return Math.max(level * 0.03, 2);
  const lastDay = history[history.length - 1]!.dayIndex;
  let sumSq = 0;
  for (const p of history) {
    const weeksBack = (lastDay - p.dayIndex) / 7;
    const fitted = level - weeklySlope * weeksBack;
    const err = p.topE1rm - fitted;
    sumSq += err * err;
  }
  const std = Math.sqrt(sumSq / Math.max(history.length - 2, 1));
  return Math.max(std, level * 0.015, 1.0);
}

/** Holt's damped linear trend over irregular session timestamps. */
function fitHoltDamped(
  history: SessionPoint[],
  phi: number,
  alpha = 0.45,
  beta = 0.25,
): { level: number; weeklySlope: number } {
  const first = history[0]!;
  let level = first.topE1rm;
  let slope =
    history.length >= 2
      ? (history[1]!.topE1rm - first.topE1rm) /
        Math.max((history[1]!.dayIndex - first.dayIndex) / 7, 0.5)
      : 0;

  // Clamp initial slope to physiologically plausible bounds (-3..+4 kg/week).
  slope = Math.max(-3, Math.min(4, slope));

  for (let i = 1; i < history.length; i++) {
    const prev = history[i - 1]!;
    const cur = history[i]!;
    const dtWeeks = Math.max((cur.dayIndex - prev.dayIndex) / 7, 0.25);

    const predicted = level + slope * dtWeeks;
    const prevLevel = level;
    level = alpha * cur.topE1rm + (1 - alpha) * predicted;
    const instantSlope = (level - prevLevel) / dtWeeks;
    slope = beta * instantSlope + (1 - beta) * (slope * Math.pow(phi, dtWeeks));
    slope = Math.max(-3, Math.min(4, slope));
  }

  return { level, weeklySlope: slope };
}

function dampedSum(phi: number, horizonWeeks: number): number {
  let total = 0;
  for (let k = 1; k <= horizonWeeks; k++) {
    total += Math.pow(phi, k);
  }
  return total;
}

/** Median of numeric array (assumes non-empty). */
function median(nums: number[]): number {
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1]! + sorted[mid]!) / 2
    : sorted[mid]!;
}

/** Robust EWMA level + shrunk Theil-Sen median slope (percentage-bounded). */
function fitShrunkRobust(history: SessionPoint[]): {
  level: number;
  weeklySlope: number;
} {
  // Exponentially weighted level over recent sessions (smooths single-day noise/deloads).
  let level = history[0]!.topE1rm;
  for (let i = 1; i < history.length; i++) {
    level = 0.45 * history[i]!.topE1rm + 0.55 * level;
  }

  // Pairwise slopes for pairs >= 1 week apart (Theil-Sen median ignores outliers/deloads).
  const slopes: number[] = [];
  for (let i = 0; i < history.length; i++) {
    for (let j = i + 1; j < history.length; j++) {
      const dtWeeks = (history[j]!.dayIndex - history[i]!.dayIndex) / 7;
      if (dtWeeks >= 1) {
        slopes.push((history[j]!.topE1rm - history[i]!.topE1rm) / dtWeeks);
      }
    }
  }

  if (slopes.length === 0) return { level, weeklySlope: 0 };

  const rawSlope = median(slopes);
  // Shrink toward 0 when history is short, and cap to [-0.35%, +0.85%] of level per week.
  const shrink = history.length / (history.length + 8);
  const maxUp = Math.max(level * 0.0085, 0.5);
  const maxDown = -Math.max(level * 0.0035, 0.25);
  const weeklySlope = Math.max(maxDown, Math.min(maxUp, rawSlope * shrink));

  return { level, weeklySlope };
}

/** Forecast e1RM `horizonWeeks` ahead from a chronological session history. */
export function forecastE1rm(
  history: SessionPoint[],
  horizonWeeks: number,
  model: ModelName,
): ForecastOutput {
  const last = history[history.length - 1]!;

  if (model === "M0_naive" || history.length < 2) {
    const std = estimateResidualStd(history, last.topE1rm, 0);
    const halfWidth = 1.28 * std * Math.sqrt(horizonWeeks / 2);
    return {
      mid: last.topE1rm,
      low: Math.max(0, last.topE1rm - halfWidth),
      high: last.topE1rm + halfWidth,
      weeklySlope: 0,
    };
  }

  if (model === "M5_ewma_level" || model === "M4_shrunk_robust") {
    const { level, weeklySlope } = fitShrunkRobust(history);
    const slope = model === "M5_ewma_level" ? 0 : weeklySlope;
    const phi = 0.72;
    const mid = Math.max(0, level + slope * dampedSum(phi, horizonWeeks));
    const std = estimateResidualStd(history, level, slope);
    const halfWidth = 1.28 * std * Math.sqrt(horizonWeeks / 2);
    return {
      mid,
      low: Math.max(0, mid - halfWidth),
      high: mid + halfWidth,
      weeklySlope: slope,
    };
  }

  if (model === "M1_ols") {
    const n = history.length;
    const xs = history.map((p) => p.dayIndex / 7);
    const ys = history.map((p) => p.topE1rm);
    const meanX = xs.reduce((a, b) => a + b, 0) / n;
    const meanY = ys.reduce((a, b) => a + b, 0) / n;
    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i++) {
      const dx = xs[i]! - meanX;
      num += dx * (ys[i]! - meanY);
      den += dx * dx;
    }
    const slope = den > 0 ? num / den : 0;
    const intercept = meanY - slope * meanX;
    const lastX = xs[n - 1]!;
    const currentFitted = intercept + slope * lastX;
    const mid = Math.max(0, currentFitted + slope * horizonWeeks);
    const std = estimateResidualStd(history, currentFitted, slope);
    const halfWidth = 1.28 * std * Math.sqrt(horizonWeeks / 2);
    return {
      mid,
      low: Math.max(0, mid - halfWidth),
      high: mid + halfWidth,
      weeklySlope: slope,
    };
  }

  const phi =
    model === "M2_holt_075"
      ? 0.75
      : model === "M2_holt_092"
        ? 0.92
        : 0.85;

  const { level, weeklySlope } = fitHoltDamped(history, phi);
  let effectiveSlope = weeklySlope;

  if (model === "M3_damped_gap_vol" && history.length >= 4) {
    // Check training consistency (median gap) and recent volume trend.
    const recent = history.slice(-4);
    const gaps: number[] = [];
    for (let i = 1; i < recent.length; i++) {
      gaps.push(recent[i]!.dayIndex - recent[i - 1]!.dayIndex);
    }
    const maxRecentGap = Math.max(...gaps);
    // If lifter had a >14 day layoff recently, shrink positive extrapolation.
    if (maxRecentGap > 14 && effectiveSlope > 0) {
      effectiveSlope *= 0.6;
    }

    // Mild volume momentum check: if recent 2 sessions tonnage dropped >25%, dampen slope.
    const olderVol =
      (recent[0]!.tonnageKg + recent[1]!.tonnageKg) / 2;
    const newerVol =
      (recent[2]!.tonnageKg + recent[3]!.tonnageKg) / 2;
    if (olderVol > 0 && newerVol < olderVol * 0.75 && effectiveSlope > 0) {
      effectiveSlope *= 0.7;
    }
  }

  const mid = Math.max(0, level + effectiveSlope * dampedSum(phi, horizonWeeks));
  const std = estimateResidualStd(history, level, effectiveSlope);
  const halfWidth = 1.28 * std * Math.sqrt(horizonWeeks / 2);

  return {
    mid,
    low: Math.max(0, mid - halfWidth),
    high: mid + halfWidth,
    weeklySlope: effectiveSlope,
  };
}
