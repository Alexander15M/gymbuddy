import { createReadStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline";
import { forecastE1rm, type ModelName, type SessionPoint } from "./models";

interface MeetEntry {
  date: string;
  dayAbs: number;
  squatKg: number;
  benchKg: number;
  deadliftKg: number;
  bodyweightKg: number;
}

function isoDateToDays(isoDate: string): number {
  return Math.floor(new Date(`${isoDate}T00:00:00.000Z`).getTime() / 86_400_000);
}

/** Fast CSV split for OpenPowerlifting rows (handles quoted commas). */
function splitRow(line: string): string[] {
  if (!line.includes('"')) return line.split(",");
  const out: string[] = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQ = !inQ;
      }
    } else if (ch === "," && !inQ) {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

async function main() {
  const csvPath = resolve(
    process.argv[2] ??
      "dataset/openpowerlifting/openpowerlifting-2024-01-06-4c732975.csv",
  );
  const maxLifters = Number(process.argv[3] ?? "2000");

  const rl = createInterface({
    input: createReadStream(csvPath, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });

  let headers: string[] | null = null;
  let nameIdx = -1;
  let sexIdx = -1;
  let equipIdx = -1;
  let bwIdx = -1;
  let squatIdx = -1;
  let benchIdx = -1;
  let deadliftIdx = -1;
  let dateIdx = -1;

  const byLifter = new Map<string, MeetEntry[]>();
  let totalRows = 0;

  for await (const line of rl) {
    if (!line) continue;
    if (!headers) {
      headers = splitRow(line);
      nameIdx = headers.indexOf("Name");
      sexIdx = headers.indexOf("Sex");
      equipIdx = headers.indexOf("Equipment");
      bwIdx = headers.indexOf("BodyweightKg");
      squatIdx = headers.indexOf("Best3SquatKg");
      benchIdx = headers.indexOf("Best3BenchKg");
      deadliftIdx = headers.indexOf("Best3DeadliftKg");
      dateIdx = headers.indexOf("Date");
      continue;
    }

    totalRows++;
    const cols = splitRow(line);
    if (cols[equipIdx] !== "Raw") continue;
    const date = cols[dateIdx] ?? "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < "2015-01-01") continue;

    const name = cols[nameIdx] ?? "";
    const sex = cols[sexIdx] ?? "";
    if (!name) continue;

    const squatKg = Number(cols[squatIdx] ?? "");
    const benchKg = Number(cols[benchIdx] ?? "");
    const deadliftKg = Number(cols[deadliftIdx] ?? "");
    const bodyweightKg = Number(cols[bwIdx] ?? "");
    if (
      !(squatKg > 0 || benchKg > 0 || deadliftKg > 0) ||
      !(bodyweightKg > 30)
    ) {
      continue;
    }

    const key = `${name}|${sex}`;
    let list = byLifter.get(key);
    if (!list) {
      if (byLifter.size >= maxLifters * 6) continue;
      list = [];
      byLifter.set(key, list);
    }
    list.push({
      date,
      dayAbs: isoDateToDays(date),
      squatKg: squatKg > 0 ? squatKg : 0,
      benchKg: benchKg > 0 ? benchKg : 0,
      deadliftKg: deadliftKg > 0 ? deadliftKg : 0,
      bodyweightKg,
    });
  }

  // Keep lifters with >= 5 distinct meet dates (up to maxLifters).
  const qualified: MeetEntry[][] = [];
  for (const entries of byLifter.values()) {
    entries.sort((a, b) => a.dayAbs - b.dayAbs);
    // Deduplicate same-date meets
    const dedup: MeetEntry[] = [];
    for (const e of entries) {
      if (dedup.length === 0 || dedup[dedup.length - 1]!.date !== e.date) {
        dedup.push(e);
      }
    }
    if (dedup.length >= 5) {
      qualified.push(dedup);
      if (qualified.length >= maxLifters) break;
    }
  }

  const models: ModelName[] = [
    "M0_naive",
    "M1_ols",
    "M2_holt_075",
    "M2_holt_085",
    "M5_ewma_level",
    "M4_shrunk_robust",
  ];
  const lifts: Array<{
    name: string;
    pick: (m: MeetEntry) => number;
  }> = [
    { name: "Squat", pick: (m) => m.squatKg },
    { name: "Bench", pick: (m) => m.benchKg },
    { name: "Deadlift", pick: (m) => m.deadliftKg },
  ];

  // Evaluate next-meet predictions for horizons in [6..24 weeks] (42..168 days)
  const rows: string[][] = [];
  for (const model of models) {
    const cells: string[] = [model];
    for (const lift of lifts) {
      let n = 0;
      let sumAbs = 0;
      let sumPct = 0;
      let cov = 0;

      for (const meets of qualified) {
        const liftPoints = meets
          .map((m) => ({
            date: m.date,
            dayAbs: m.dayAbs,
            val: lift.pick(m),
          }))
          .filter((p) => p.val > 0);
        if (liftPoints.length < 5) continue;

        const firstDay = liftPoints[0]!.dayAbs;
        const series: SessionPoint[] = liftPoints.map((p) => ({
          date: p.date,
          dayIndex: p.dayAbs - firstDay,
          topE1rm: p.val,
          tonnageKg: p.val,
          workingSets: 1,
        }));

        for (let i = 3; i < series.length - 1; i++) {
          const history = series.slice(Math.max(0, i - 6), i + 1);
          const next = series[i + 1]!;
          const gapDays = next.dayIndex - series[i]!.dayIndex;
          if (gapDays < 42 || gapDays > 168) continue; // 6 to 24 weeks

          const horizonWeeks = Math.max(1, Math.round(gapDays / 7));
          const pred = forecastE1rm(history, horizonWeeks, model);
          const err = Math.abs(next.topE1rm - pred.mid);
          sumAbs += err;
          sumPct += (err / next.topE1rm) * 100;
          if (next.topE1rm >= pred.low && next.topE1rm <= pred.high) cov++;
          n++;
        }
      }

      const mae = n > 0 ? (sumAbs / n).toFixed(2) : "0";
      const mape = n > 0 ? (sumPct / n).toFixed(2) : "0";
      const covPct = n > 0 ? ((cov / n) * 100).toFixed(1) : "0";
      cells.push(`${mae} kg (${mape}%, cov ${covPct}%, n=${n})`);
    }
    rows.push(cells);
  }

  const report = [
    `# OpenPowerlifting Multi-Lifter Calibration`,
    ``,
    `- **CSV**: ${csvPath}`,
    `- **Rows scanned**: ${totalRows.toLocaleString("en-US")}`,
    `- **Qualified Raw lifters (>= 5 meets since 2015)**: ${qualified.length}`,
    `- **Forecast horizon**: Next meet 6–24 weeks ahead (using prior 4–7 meets)`,
    ``,
    `| Model | Squat | Bench | Deadlift |`,
    `| --- | --- | --- | --- |`,
    ...rows.map((r) => `| ${r.join(" | ")} |`),
    ``,
  ].join("\n");

  const outPath = resolve("scratch/calibration/openpowerlifting-report.md");
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, report, "utf8");
  console.log(report);
  console.log(`Saved report to ${outPath}`);
}

main().catch((err) => {
  console.error("OpenPowerlifting calibration failed:", err);
  process.exitCode = 1;
});
