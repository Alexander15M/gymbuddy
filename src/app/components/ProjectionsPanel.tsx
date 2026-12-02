"use client";

import { useState } from "react";
import {
  type ExerciseProjection,
  PROJECTION_MIN_SESSIONS,
  PROJECTION_MIN_SPAN_DAYS,
} from "../../domain/projections";

interface ProjectionsPanelProps {
  initialProjections: ExerciseProjection[];
}

export function ProjectionsPanel({
  initialProjections,
}: ProjectionsPanelProps) {
  const [selectedName, setSelectedName] = useState<string>(
    initialProjections[0]?.exerciseName ?? "",
  );

  if (initialProjections.length === 0) {
    return (
      <section style={cardStyle}>
        <h2 style={{ margin: 0, fontSize: "1.1rem" }}>Lift Projections</h2>
        <div style={{ color: "#93a4bd", fontSize: "0.9rem" }}>
          Log weighted sets (1–10 reps) to unlock deterministic 4–12 week e1RM
          and working-weight projections.
        </div>
      </section>
    );
  }

  const selected =
    initialProjections.find((p) => p.exerciseName === selectedName) ??
    initialProjections[0]!;

  return (
    <section style={cardStyle}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "0.75rem",
          flexWrap: "wrap",
        }}
      >
        <h2 style={{ margin: 0, fontSize: "1.1rem" }}>
          Lift Weight Projections
        </h2>
        <select
          value={selected.exerciseName}
          onChange={(e) => setSelectedName(e.target.value)}
          style={{
            padding: "0.4rem 0.65rem",
            borderRadius: "8px",
            border: "1px solid #253147",
            backgroundColor: "#0b0f17",
            color: "#e6edf7",
            fontSize: "0.88rem",
          }}
        >
          {initialProjections.map((p) => (
            <option key={p.exerciseName} value={p.exerciseName}>
              {p.exerciseName} ({p.sessionsLogged} sessions
              {p.status === "ready" ? "" : " · collecting data"})
            </option>
          ))}
        </select>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
          gap: "0.65rem",
        }}
      >
        <StatBox
          label="Previous 4w Peak e1RM"
          value={
            selected.previousWindowE1rm !== null
              ? `${selected.previousWindowE1rm} ${selected.unit}`
              : "—"
          }
        />
        <StatBox
          label="Current 4w Peak e1RM"
          value={
            selected.currentWindowE1rm !== null
              ? `${selected.currentWindowE1rm} ${selected.unit}`
              : "—"
          }
          sub={
            selected.relativeStrengthBw !== null
              ? `${selected.relativeStrengthBw}x BW`
              : undefined
          }
        />
        <StatBox
          label="History Logged"
          value={`${selected.sessionsLogged} sessions`}
          sub={`${selected.spanDays}d span · target ${selected.targetReps} reps`}
        />
      </div>

      {selected.status === "insufficient_data" ? (
        <div
          style={{
            padding: "0.85rem",
            borderRadius: "8px",
            backgroundColor: "#0b0f17",
            border: "1px solid #253147",
            color: "#93a4bd",
            fontSize: "0.88rem",
          }}
        >
          <strong>Insufficient data for projection.</strong> Need at least{" "}
          <code>{PROJECTION_MIN_SESSIONS} sessions</code> across{" "}
          <code>{PROJECTION_MIN_SPAN_DAYS} days (6 weeks)</code> for{" "}
          <strong>{selected.exerciseName}</strong> (currently{" "}
          {selected.sessionsLogged} sessions, {selected.spanDays} days).
        </div>
      ) : (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
            gap: "0.75rem",
          }}
        >
          {selected.horizons.map((h) => (
            <div
              key={h.horizonWeeks}
              style={{
                padding: "0.85rem",
                borderRadius: "10px",
                backgroundColor: "#0b0f17",
                border: "1px solid #253147",
                display: "grid",
                gap: "0.3rem",
              }}
            >
              <div style={{ fontSize: "0.8rem", color: "#38bdf8", fontWeight: 600 }}>
                +{h.horizonWeeks} Weeks Projected
              </div>
              <div style={{ fontSize: "1.15rem", fontWeight: 700 }}>
                {h.e1rm.mid} {selected.unit}{" "}
                <span style={{ fontSize: "0.78rem", color: "#93a4bd", fontWeight: 400 }}>
                  e1RM
                </span>
              </div>
              <div style={{ fontSize: "0.78rem", color: "#93a4bd" }}>
                80% range: {h.e1rm.low}–{h.e1rm.high} {selected.unit}
              </div>
              <div
                style={{
                  marginTop: "0.25rem",
                  paddingTop: "0.35rem",
                  borderTop: "1px solid #253147",
                  fontSize: "0.85rem",
                }}
              >
                Working @ {selected.targetReps} reps:{" "}
                <strong>
                  {h.workingWeight.mid} {selected.unit}
                </strong>
                <div style={{ fontSize: "0.76rem", color: "#93a4bd" }}>
                  Range: {h.workingWeight.low}–{h.workingWeight.high}{" "}
                  {selected.unit}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function StatBox({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub?: string | undefined;
}) {
  return (
    <div
      style={{
        padding: "0.75rem",
        borderRadius: "8px",
        backgroundColor: "#0b0f17",
        border: "1px solid #253147",
      }}
    >
      <div style={{ fontSize: "0.75rem", color: "#93a4bd" }}>{label}</div>
      <div style={{ fontSize: "1.08rem", fontWeight: 600 }}>{value}</div>
      {sub && <div style={{ fontSize: "0.75rem", color: "#93a4bd" }}>{sub}</div>}
    </div>
  );
}

const cardStyle = {
  display: "grid",
  gap: "1rem",
  padding: "1.25rem",
  backgroundColor: "#131a26",
  border: "1px solid #253147",
  borderRadius: "12px",
} as const;
