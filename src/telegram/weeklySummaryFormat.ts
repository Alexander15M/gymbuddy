import type { WeeklyReport } from "../domain/analytics";

export function localIsoDate(now: Date, offsetHours: number): string {
  const shifted = new Date(now.getTime() + offsetHours * 3_600_000);
  return shifted.toISOString().slice(0, 10);
}

export function formatWeeklySummaryFallback(report: WeeklyReport): string {
  const cur = report.currentWeek;
  if (cur.workoutCount === 0) {
    return `Resumen semanal (${cur.fromDate} a ${cur.toDate}): no hubo entrenamientos registrados esta semana. Cuando retomes, aquí sigo para llevar el registro.`;
  }

  const groups = cur.byMuscleGroup
    .map((g) => `- ${g.muscleGroup}: ${g.sets} series`)
    .join("\n");

  return [
    `Resumen semanal (${cur.fromDate} a ${cur.toDate}): ${cur.workoutCount} entrenamiento(s), ${cur.totalSets} series en total.`,
    groups,
  ]
    .filter(Boolean)
    .join("\n");
}
