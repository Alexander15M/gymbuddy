"use client";

import { useState } from "react";

interface SyncTokenMeta {
  id: string;
  label: string;
  lastUsedAt: string | null;
  createdAt: string;
}

interface HealthMetricView {
  metricDate: string;
  source: string;
  bodyWeightKg: number | null;
  steps: number | null;
  activeEnergyKcal: number | null;
  sleepDurationMinutes: number | null;
  restingHrBpm: number | null;
  hrvMs: number | null;
}

interface HealthSyncPanelProps {
  initialTokens: SyncTokenMeta[];
  latestMetric: HealthMetricView | null;
}

export function HealthSyncPanel({
  initialTokens,
  latestMetric,
}: HealthSyncPanelProps) {
  const [tokens, setTokens] = useState<SyncTokenMeta[]>(initialTokens);
  const [label, setLabel] = useState("iOS Shortcuts");
  const [newToken, setNewToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function createToken() {
    setBusy(true);
    try {
      const res = await fetch("/api/v1/health/tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label }),
      });
      if (res.ok) {
        const created = (await res.json()) as {
          id: string;
          label: string;
          token: string;
          createdAt: string;
        };
        setNewToken(created.token);
        setTokens((prev) => [
          {
            id: created.id,
            label: created.label,
            lastUsedAt: null,
            createdAt: created.createdAt,
          },
          ...prev,
        ]);
      }
    } finally {
      setBusy(false);
    }
  }

  async function revokeToken(id: string) {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/health/tokens?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setTokens((prev) => prev.filter((t) => t.id !== id));
      }
    } finally {
      setBusy(false);
    }
  }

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
      <h2 style={{ margin: 0, fontSize: "1.1rem" }}>
        Apple Health / Google Health Sync
      </h2>

      {latestMetric ? (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))",
            gap: "0.6rem",
          }}
        >
          <MetricBox
            label={`Body Weight (${latestMetric.metricDate})`}
            value={
              latestMetric.bodyWeightKg !== null
                ? `${latestMetric.bodyWeightKg} kg`
                : "—"
            }
          />
          <MetricBox
            label="Steps"
            value={
              latestMetric.steps !== null
                ? latestMetric.steps.toLocaleString("en-US")
                : "—"
            }
          />
          <MetricBox
            label="Sleep"
            value={
              latestMetric.sleepDurationMinutes !== null
                ? `${(latestMetric.sleepDurationMinutes / 60).toFixed(1)} h`
                : "—"
            }
          />
          <MetricBox
            label="RHR / HRV"
            value={
              latestMetric.restingHrBpm !== null || latestMetric.hrvMs !== null
                ? `${latestMetric.restingHrBpm ?? "—"} bpm / ${latestMetric.hrvMs ?? "—"} ms`
                : "—"
            }
          />
        </div>
      ) : (
        <div style={{ fontSize: "0.88rem", color: "#93a4bd" }}>
          No Health metrics synced yet. Generate a bearer token below and push
          to <code>POST /api/v1/health/sync</code> from iOS Shortcuts, Health
          Auto Export, or Android sync tools.
        </div>
      )}

      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
        <input
          type="text"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="Token label"
          style={{
            flex: 1,
            minWidth: "180px",
            padding: "0.5rem 0.7rem",
            borderRadius: "8px",
            border: "1px solid #253147",
            backgroundColor: "#0b0f17",
            color: "#e6edf7",
          }}
        />
        <button
          type="button"
          disabled={busy}
          onClick={createToken}
          style={{
            padding: "0.5rem 0.9rem",
            borderRadius: "8px",
            border: "none",
            backgroundColor: "#38bdf8",
            color: "#0b0f17",
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          New Sync Token
        </button>
      </div>

      {newToken && (
        <div
          style={{
            padding: "0.8rem",
            borderRadius: "8px",
            backgroundColor: "#0b0f17",
            border: "1px solid #22c55e",
            fontSize: "0.84rem",
            display: "grid",
            gap: "0.4rem",
          }}
        >
          <strong style={{ color: "#22c55e" }}>
            Copy token now (shown once):
          </strong>
          <code style={{ wordBreak: "break-all" }}>{newToken}</code>
          <span style={{ color: "#93a4bd" }}>
            Header: <code>Authorization: Bearer {newToken}</code>
          </span>
        </div>
      )}

      {tokens.length > 0 && (
        <div style={{ display: "grid", gap: "0.45rem" }}>
          {tokens.map((t) => (
            <div
              key={t.id}
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                padding: "0.55rem 0.75rem",
                borderRadius: "8px",
                backgroundColor: "#0b0f17",
                border: "1px solid #253147",
                fontSize: "0.85rem",
              }}
            >
              <div>
                <strong>{t.label}</strong>{" "}
                <span style={{ color: "#93a4bd" }}>
                  {t.lastUsedAt
                    ? `· last used ${new Date(t.lastUsedAt).toLocaleDateString()}`
                    : "· unused"}
                </span>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => revokeToken(t.id)}
                style={{
                  background: "none",
                  border: "1px solid #253147",
                  color: "#f87171",
                  borderRadius: "6px",
                  padding: "0.25rem 0.6rem",
                  cursor: "pointer",
                  fontSize: "0.8rem",
                }}
              >
                Revoke
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function MetricBox({ label, value }: { label: string; value: string }) {
  return (
    <div
      style={{
        padding: "0.7rem",
        borderRadius: "8px",
        backgroundColor: "#0b0f17",
        border: "1px solid #253147",
      }}
    >
      <div style={{ fontSize: "0.75rem", color: "#93a4bd" }}>{label}</div>
      <div style={{ fontSize: "1.05rem", fontWeight: 600 }}>{value}</div>
    </div>
  );
}
