"use client";

import { useState } from "react";
import type { TonnageSummary } from "../../domain/tonnage";
import type { WeightUnit } from "../../domain/workout";

interface TonnageDashboardProps {
  initialSummary: TonnageSummary;
}

function formatNumber(n: number): string {
  return n.toLocaleString("en-US", { maximumFractionDigits: 1 });
}

export function TonnageDashboard({ initialSummary }: TonnageDashboardProps) {
  const [summary, setSummary] = useState<TonnageSummary>(initialSummary);
  const [loading, setLoading] = useState(false);

  async function switchUnit(unit: WeightUnit) {
    if (unit === summary.unit) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/v1/analytics/tonnage?unit=${unit}`);
      if (res.ok) {
        const next = (await res.json()) as TonnageSummary;
        setSummary(next);
      }
    } finally {
      setLoading(false);
    }
  }

  const maxTrend = Math.max(
    ...summary.weeklyTrend.map((p) => p.tonnage),
    1,
  );

  return (
    <section
      style={{
        display: "grid",
        gap: "1rem",
        padding: "1.25rem",
        backgroundColor: "#131a26",
        border: "1px solid #253147",
        borderRadius: "12px",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "1rem",
        }}
      >
        <h2 style={{ margin: 0, fontSize: "1.1rem" }}>
          Total Volume / Tonnage
        </h2>
        <div style={{ display: "flex", gap: "0.35rem" }}>
          {(["kg", "lb"] as const).map((unit) => (
            <button
              key={unit}
              type="button"
              disabled={loading}
              onClick={() => switchUnit(unit)}
              style={{
                padding: "0.3rem 0.65rem",
                borderRadius: "6px",
                border: "1px solid #253147",
                backgroundColor:
                  summary.unit === unit ? "#38bdf8" : "transparent",
                color: summary.unit === unit ? "#0b0f17" : "#93a4bd",
                fontWeight: 600,
                cursor: "pointer",
                fontSize: "0.82rem",
              }}
            >
              {unit.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
          gap: "0.75rem",
        }}
      >
        {[
          { label: "This Week", bucket: summary.week },
          { label: "This Month", bucket: summary.month },
          { label: "All-Time", bucket: summary.allTime },
        ].map(({ label, bucket }) => (
          <div
            key={label}
            style={{
              padding: "0.9rem",
              borderRadius: "10px",
              backgroundColor: "#0b0f17",
              border: "1px solid #253147",
            }}
          >
            <div style={{ fontSize: "0.8rem", color: "#93a4bd" }}>{label}</div>
            <div
              style={{
                fontSize: "1.35rem",
                fontWeight: 700,
                margin: "0.2rem 0",
              }}
            >
              {formatNumber(bucket.tonnage)} {summary.unit}
            </div>
            <div style={{ fontSize: "0.8rem", color: "#93a4bd" }}>
              {bucket.workoutCount} workouts · {bucket.setCount} sets
            </div>
          </div>
        ))}
      </div>

      <div>
        <div
          style={{
            fontSize: "0.82rem",
            color: "#93a4bd",
            marginBottom: "0.5rem",
          }}
        >
          8-week tonnage trend ({summary.unit})
        </div>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(8, 1fr)",
            gap: "0.45rem",
            alignItems: "end",
            height: "96px",
            padding: "0.65rem",
            borderRadius: "10px",
            backgroundColor: "#0b0f17",
            border: "1px solid #253147",
          }}
        >
          {summary.weeklyTrend.map((point) => {
            const pct = Math.max(
              Math.round((point.tonnage / maxTrend) * 100),
              point.tonnage > 0 ? 8 : 3,
            );
            return (
              <div
                key={point.weekStart}
                title={`${point.weekStart}: ${formatNumber(point.tonnage)} ${summary.unit} (${point.workoutCount} workouts)`}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "flex-end",
                  height: "100%",
                  gap: "0.25rem",
                }}
              >
                <div
                  style={{
                    width: "100%",
                    height: `${pct}%`,
                    backgroundColor:
                      point.tonnage > 0 ? "#38bdf8" : "#253147",
                    borderRadius: "4px 4px 0 0",
                  }}
                />
                <span style={{ fontSize: "0.68rem", color: "#93a4bd" }}>
                  {point.weekStart.slice(5)}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
