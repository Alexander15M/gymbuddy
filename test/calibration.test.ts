import { describe, expect, it } from "vitest";
import {
  generateSyntheticBenchmark,
  parseStrengthCsv,
} from "../scripts/calibration/datasets";
import {
  brzyckiE1rm,
  buildSessionSeries,
  epleyE1rm,
  forecastE1rm,
} from "../scripts/calibration/models";

describe("Stage 11 calibration models & parsers", () => {
  it("computes Epley and Brzycki e1RM accurately", () => {
    expect(epleyE1rm(100, 1)).toBe(100);
    expect(epleyE1rm(100, 6)).toBeCloseTo(120, 4);
    expect(brzyckiE1rm(100, 1)).toBe(100);
    expect(brzyckiE1rm(100, 6)).toBeCloseTo(116.129, 2);
  });

  it("parses Strong App CSV with warmups and lb-to-kg conversion", () => {
    const csv = [
      "Date,Workout Name,Exercise Name,Set Order,Weight,Reps,RPE",
      "2026-05-01 10:00:00,Push,Bench Press (Barbell),W,95,8,",
      "2026-05-01 10:05:00,Push,Bench Press (Barbell),1,185,5,8",
      "2026-05-08 10:05:00,Push,Bench Press (Barbell),1,190,5,8.5",
    ].join("\n");

    const rows = parseStrengthCsv(csv, "lb");
    expect(rows).toHaveLength(3);
    expect(rows[0]?.isWarmup).toBe(true);
    expect(rows[1]?.weightKg).toBeCloseTo(83.91, 1);
    expect(rows[1]?.rpe).toBe(8);

    const series = buildSessionSeries(rows, {
      formula: "epley",
      repCap: 12,
      excludeWarmups: true,
    });
    expect(series).toHaveLength(2);
    expect(series[1]!.topE1rm).toBeGreaterThan(series[0]!.topE1rm);
  });

  it("produces damped projections that taper compared to uncapped OLS", () => {
    const synthetic = generateSyntheticBenchmark().filter(
      (r) => r.exercise === "Bench Press (Beginner)",
    );
    const series = buildSessionSeries(synthetic, {
      formula: "epley",
      repCap: 12,
      excludeWarmups: true,
    });
    const history = series.slice(0, 16);

    const ols12 = forecastE1rm(history, 12, "M1_ols");
    const holt12 = forecastE1rm(history, 12, "M2_holt_085");

    expect(holt12.low).toBeLessThan(holt12.mid);
    expect(holt12.mid).toBeLessThan(holt12.high);
    expect(holt12.mid).toBeLessThan(ols12.mid);
  });
});
