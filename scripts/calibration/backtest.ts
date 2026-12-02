import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { generateSyntheticBenchmark, parseStrengthCsv } from "./datasets";
import {
  buildSessionSeries,
  type E1rmFormula,
  forecastE1rm,
  type ModelName,
  type RawSetLog,
  type SessionPoint,
} from "./models";

interface EvalMetrics {
  n: number;
  maeKg: number;
  mapePct: number;
  coveragePct: number;
}

function groupByExercise(rows: RawSetLog[]): Map<string, RawSetLog[]> {
  const map = new Map<string, RawSetLog[]>();
  for (const r of rows) {
    const list = map.get(r.exercise) ?? [];
    list.push(r);
    map.set(r.exercise, list);
  }
  return map;
}

/** Find actual session closest to `targetDay` within ±5 days. */
function findActualNear(
  series: SessionPoint[],
  targetDay: number,
  toleranceDays = 5,
): SessionPoint | null {
  let best: SessionPoint | null = null;
  let bestDist = Infinity;
  for (const p of series) {
    const dist = Math.abs(p.dayIndex - targetDay);
    if (dist <= toleranceDays && dist < bestDist) {
      best = p;
      bestDist = dist;
    }
  }
  return best;
}

function evaluateConfig(
  seriesList: SessionPoint[][],
  options: {
    model: ModelName;
    horizonWeeks: number;
    minHistoryWeeks: number;
    minSessions: number;
    lookbackWeeks: number;
  },
): EvalMetrics {
  let n = 0;
  let sumAbsErr = 0;
  let sumPctErr = 0;
  let covered = 0;

  for (const series of seriesList) {
    for (let i = 0; i < series.length; i++) {
      const anchor = series[i]!;
      const minDay = anchor.dayIndex - options.lookbackWeeks * 7;
      const history = series.filter(
        (p) => p.dayIndex >= minDay && p.dayIndex <= anchor.dayIndex,
      );
      if (history.length < options.minSessions) continue;

      const spanDays =
        history[history.length - 1]!.dayIndex - history[0]!.dayIndex;
      if (spanDays < options.minHistoryWeeks * 7 - 3) continue;

      const targetDay = anchor.dayIndex + options.horizonWeeks * 7;
      const actual = findActualNear(series, targetDay);
      if (!actual) continue;

      const pred = forecastE1rm(history, options.horizonWeeks, options.model);
      const err = Math.abs(actual.topE1rm - pred.mid);
      sumAbsErr += err;
      sumPctErr += actual.topE1rm > 0 ? (err / actual.topE1rm) * 100 : 0;
      if (actual.topE1rm >= pred.low && actual.topE1rm <= pred.high) {
        covered++;
      }
      n++;
    }
  }

  return {
    n,
    maeKg: n > 0 ? Math.round((sumAbsErr / n) * 100) / 100 : 0,
    mapePct: n > 0 ? Math.round((sumPctErr / n) * 100) / 100 : 0,
    coveragePct: n > 0 ? Math.round((covered / n) * 1000) / 10 : 0,
  };
}

function formatTable(headers: string[], rows: string[][]): string {
  const sep = headers.map(() => "---");
  return [
    `| ${headers.join(" | ")} |`,
    `| ${sep.join(" | ")} |`,
    ...rows.map((r) => `| ${r.join(" | ")} |`),
  ].join("\n");
}

async function main() {
  const csvArg = process.argv[2];
  let datasetLabel = "Synthetic 5-Archetype Benchmark (28 weeks)";
  let rawRows: RawSetLog[];

  if (csvArg) {
    const fullPath = resolve(csvArg);
    const csvText = await readFile(fullPath, "utf8");
    const defaultUnit = process.argv[3] === "kg" ? "kg" : "lb";
    rawRows = parseStrengthCsv(csvText, defaultUnit);
    datasetLabel = `CSV: ${csvArg} (${rawRows.length} sets, defaultUnit=${defaultUnit})`;
  } else {
    rawRows = generateSyntheticBenchmark();
  }

  const byExercise = groupByExercise(rawRows);
  const eligibleExercises = [...byExercise.entries()].filter(
    ([, sets]) => sets.length >= 12,
  );

  const buildAll = (formula: E1rmFormula, repCap: number | null) =>
    eligibleExercises
      .map(([, sets]) =>
        buildSessionSeries(sets, {
          formula,
          repCap,
          excludeWarmups: true,
        }),
      )
      .filter((s) => s.length >= 6);

  const baseSeries = buildAll("epley", 12);

  // 1. Model comparison across 4w / 8w / 12w horizons (min 6w history, 4 sessions)
  const models: ModelName[] = [
    "M0_naive",
    "M1_ols",
    "M2_holt_075",
    "M2_holt_085",
    "M3_damped_gap_vol",
    "M5_ewma_level",
    "M4_shrunk_robust",
  ];
  const horizons = [4, 8, 12];
  const modelRows: string[][] = [];
  for (const model of models) {
    const cells: string[] = [model];
    for (const h of horizons) {
      const m = evaluateConfig(baseSeries, {
        model,
        horizonWeeks: h,
        minHistoryWeeks: 4,
        minSessions: 4,
        lookbackWeeks: 12,
      });
      cells.push(`${m.maeKg} kg (${m.mapePct}%, cov ${m.coveragePct}%, n=${m.n})`);
    }
    modelRows.push(cells);
  }

  // 2. History-length ablation (M2_holt_085, 4w and 8w horizons)
  const historyConfigs = [
    { weeks: 2, sessions: 3 },
    { weeks: 4, sessions: 4 },
    { weeks: 6, sessions: 6 },
    { weeks: 8, sessions: 8 },
    { weeks: 12, sessions: 10 },
  ];
  const historyRows: string[][] = [];
  for (const cfg of historyConfigs) {
    const m4 = evaluateConfig(baseSeries, {
      model: "M2_holt_085",
      horizonWeeks: 4,
      minHistoryWeeks: cfg.weeks,
      minSessions: cfg.sessions,
      lookbackWeeks: Math.max(cfg.weeks, 4),
    });
    const m8 = evaluateConfig(baseSeries, {
      model: "M2_holt_085",
      horizonWeeks: 8,
      minHistoryWeeks: cfg.weeks,
      minSessions: cfg.sessions,
      lookbackWeeks: Math.max(cfg.weeks, 4),
    });
    historyRows.push([
      `${cfg.weeks}w / ${cfg.sessions}+ sessions`,
      `${m4.maeKg} kg (${m4.mapePct}%, cov ${m4.coveragePct}%, n=${m4.n})`,
      `${m8.maeKg} kg (${m8.mapePct}%, cov ${m8.coveragePct}%, n=${m8.n})`,
    ]);
  }

  // 3. e1RM formula & rep-cap ablation (M2_holt_085, 4w horizon)
  const formulas: E1rmFormula[] = ["epley", "brzycki", "blended"];
  const repCaps: Array<number | null> = [8, 10, 12, null];
  const formulaRows: string[][] = [];
  for (const formula of formulas) {
    for (const cap of repCaps) {
      const series = buildAll(formula, cap);
      const m4 = evaluateConfig(series, {
        model: "M2_holt_085",
        horizonWeeks: 4,
        minHistoryWeeks: 4,
        minSessions: 4,
        lookbackWeeks: 12,
      });
      formulaRows.push([
        formula,
        cap === null ? "uncapped" : `<= ${cap}`,
        `${m4.maeKg} kg`,
        `${m4.mapePct}%`,
        `${m4.coveragePct}%`,
        String(m4.n),
      ]);
    }
  }

  const report = [
    `# Stage 11 Calibration Report`,
    ``,
    `- **Dataset**: ${datasetLabel}`,
    `- **Exercises evaluated**: ${baseSeries.length}`,
    ``,
    `## 1. Model Comparison (Epley, rep cap <= 12, lookback 12w)`,
    ``,
    formatTable(["Model", "4-Week Horizon", "8-Week Horizon", "12-Week Horizon"], modelRows),
    ``,
    `## 2. History-Length Gate Ablation (M2_holt_085)`,
    ``,
    formatTable(["Min History Window", "4-Week MAE (MAPE, Cov)", "8-Week MAE (MAPE, Cov)"], historyRows),
    ``,
    `## 3. e1RM Formula & Rep-Cap Ablation (M2_holt_085, 4-Week Horizon)`,
    ``,
    formatTable(["Formula", "Rep Cap", "MAE", "MAPE", "80% Band Cov", "Samples"], formulaRows),
    ``,
  ].join("\n");

  const outPath = resolve("scratch/calibration/report.md");
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, report, "utf8");

  console.log(report);
  console.log(`Saved calibration report to ${outPath}`);
}

main().catch((err) => {
  console.error("Calibration failed:", err);
  process.exitCode = 1;
});
