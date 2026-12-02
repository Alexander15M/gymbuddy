import type { WeightUnit, Workout } from "./workout";

const KG_PER_LB = 0.45359237;
const LB_PER_KG = 1 / KG_PER_LB;

export interface TonnageBucket {
  tonnage: number;
  workoutCount: number;
  setCount: number;
}

export interface WeeklyTonnagePoint {
  weekStart: string;
  tonnage: number;
  workoutCount: number;
}

export interface TonnageSummary {
  unit: WeightUnit;
  week: TonnageBucket;
  month: TonnageBucket;
  allTime: TonnageBucket;
  weeklyTrend: WeeklyTonnagePoint[];
}

/** Convert a weight into `targetUnit` (`kg` or `lb`). Unspecified units are treated as `targetUnit`. */
export function convertWeight(
  weight: number,
  fromUnit: WeightUnit | null,
  targetUnit: WeightUnit,
): number {
  if (!fromUnit || fromUnit === targetUnit) return weight;
  return fromUnit === "lb" ? weight * KG_PER_LB : weight * LB_PER_KG;
}

/** Deterministic ISO week Monday (YYYY-MM-DD) for a YYYY-MM-DD date string. */
export function isoWeekMonday(isoDate: string): string {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  const day = date.getUTCDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(date.getTime() + diffToMonday * 86_400_000);
  return monday.toISOString().slice(0, 10);
}

function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  return new Date(date.getTime() + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

function workoutStats(
  workout: Workout,
  targetUnit: WeightUnit,
): { tonnage: number; setCount: number } {
  let tonnage = 0;
  let setCount = 0;
  for (const ex of workout.exercises) {
    for (const set of ex.sets) {
      setCount++;
      if (
        set.reps !== null &&
        set.weight !== null &&
        set.reps > 0 &&
        set.weight > 0
      ) {
        tonnage += set.reps * convertWeight(set.weight, set.weightUnit, targetUnit);
      }
    }
  }
  return { tonnage, setCount };
}

function roundTonnage(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Compute deterministic week, month, all-time tonnage and 8-week trend. */
export function computeTonnageSummary(
  workouts: Workout[],
  targetUnit: WeightUnit,
  referenceDate: string,
): TonnageSummary {
  const currentWeekStart = isoWeekMonday(referenceDate);
  const currentWeekEnd = addDays(currentWeekStart, 6);
  const currentMonthPrefix = referenceDate.slice(0, 7); // YYYY-MM

  const week: TonnageBucket = { tonnage: 0, workoutCount: 0, setCount: 0 };
  const month: TonnageBucket = { tonnage: 0, workoutCount: 0, setCount: 0 };
  const allTime: TonnageBucket = { tonnage: 0, workoutCount: 0, setCount: 0 };

  const trendWeeks: string[] = [];
  for (let i = 7; i >= 0; i--) {
    trendWeeks.push(addDays(currentWeekStart, -7 * i));
  }
  const trendMap = new Map<string, WeeklyTonnagePoint>(
    trendWeeks.map((w) => [w, { weekStart: w, tonnage: 0, workoutCount: 0 }]),
  );

  for (const workout of workouts) {
    const { tonnage, setCount } = workoutStats(workout, targetUnit);

    allTime.tonnage += tonnage;
    allTime.workoutCount++;
    allTime.setCount += setCount;

    if (
      workout.workoutDate >= currentWeekStart &&
      workout.workoutDate <= currentWeekEnd
    ) {
      week.tonnage += tonnage;
      week.workoutCount++;
      week.setCount += setCount;
    }

    if (workout.workoutDate.startsWith(currentMonthPrefix)) {
      month.tonnage += tonnage;
      month.workoutCount++;
      month.setCount += setCount;
    }

    const wStart = isoWeekMonday(workout.workoutDate);
    const point = trendMap.get(wStart);
    if (point) {
      point.tonnage += tonnage;
      point.workoutCount++;
    }
  }

  return {
    unit: targetUnit,
    week: { ...week, tonnage: roundTonnage(week.tonnage) },
    month: { ...month, tonnage: roundTonnage(month.tonnage) },
    allTime: { ...allTime, tonnage: roundTonnage(allTime.tonnage) },
    weeklyTrend: trendWeeks.map((w) => {
      const p = trendMap.get(w)!;
      return { ...p, tonnage: roundTonnage(p.tonnage) };
    }),
  };
}
