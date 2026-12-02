"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { WeightUnit, Workout } from "../../domain/workout";

interface WorkoutHistoryEditorProps {
  initialWorkouts: Workout[];
  totalCount: number;
}

interface EditableSet {
  reps: string;
  weight: string;
  weightUnit: WeightUnit;
  notes: string;
}

interface EditableExercise {
  name: string;
  sets: EditableSet[];
}

interface EditDraft {
  id: string;
  workoutDate: string;
  workoutType: string;
  notes: string;
  exercises: EditableExercise[];
}

function toDraft(w: Workout): EditDraft {
  return {
    id: w.id,
    workoutDate: w.workoutDate,
    workoutType: w.workoutType,
    notes: w.notes ?? "",
    exercises: w.exercises.map((ex) => ({
      name: ex.canonicalName,
      sets: ex.sets.map((s) => ({
        reps: s.reps !== null ? String(s.reps) : "",
        weight: s.weight !== null ? String(s.weight) : "",
        weightUnit: s.weightUnit ?? "kg",
        notes: s.notes ?? "",
      })),
    })),
  };
}

export function WorkoutHistoryEditor({
  initialWorkouts,
  totalCount,
}: WorkoutHistoryEditorProps) {
  const router = useRouter();
  const [workouts, setWorkouts] = useState<Workout[]>(initialWorkouts);
  const [editing, setEditing] = useState<EditDraft | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function saveEdit() {
    if (!editing) return;
    setBusyId(editing.id);
    setError(null);
    try {
      const payload = {
        workoutDate: editing.workoutDate,
        workoutType: editing.workoutType,
        notes: editing.notes.trim() || null,
        exercises: editing.exercises
          .filter((ex) => ex.name.trim())
          .map((ex) => ({
            name: ex.name.trim(),
            sets: ex.sets.map((s) => {
              const weight = s.weight.trim() ? Number(s.weight) : null;
              return {
                reps: s.reps.trim() ? Number(s.reps) : null,
                weight,
                weightUnit: weight !== null ? s.weightUnit : null,
                notes: s.notes.trim() || null,
              };
            }),
          })),
      };

      const res = await fetch(`/api/v1/workouts/${editing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        setError("Failed to save workout changes.");
        return;
      }

      const updated = (await res.json()) as Workout;
      setWorkouts((prev) =>
        prev.map((w) => (w.id === updated.id ? updated : w)),
      );
      setEditing(null);
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  async function deleteWorkout(id: string) {
    setBusyId(id);
    setError(null);
    try {
      const res = await fetch(`/api/v1/workouts/${id}`, { method: "DELETE" });
      if (!res.ok) {
        setError("Failed to delete workout.");
        return;
      }
      setWorkouts((prev) => prev.filter((w) => w.id !== id));
      if (editing?.id === id) setEditing(null);
      router.refresh();
    } finally {
      setBusyId(null);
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
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <h2 style={{ margin: 0, fontSize: "1.1rem" }}>
          Workout History ({totalCount})
        </h2>
        <span style={{ fontSize: "0.8rem", color: "#93a4bd" }}>
          Log new workouts in Telegram; edit or fix sets here.
        </span>
      </div>

      {error && (
        <div style={{ color: "#f87171", fontSize: "0.88rem" }}>{error}</div>
      )}

      {workouts.length === 0 ? (
        <div style={{ color: "#93a4bd", fontSize: "0.9rem" }}>
          No workouts logged yet. Send a message to your linked Telegram bot!
        </div>
      ) : (
        <div style={{ display: "grid", gap: "0.75rem" }}>
          {workouts.map((w) => {
            const isEditing = editing?.id === w.id;
            return (
              <article
                key={w.id}
                style={{
                  padding: "0.9rem",
                  borderRadius: "10px",
                  backgroundColor: "#0b0f17",
                  border: "1px solid #253147",
                  display: "grid",
                  gap: "0.6rem",
                }}
              >
                {isEditing && editing ? (
                  <div style={{ display: "grid", gap: "0.75rem" }}>
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "1fr 1fr",
                        gap: "0.5rem",
                      }}
                    >
                      <input
                        type="date"
                        value={editing.workoutDate}
                        onChange={(e) =>
                          setEditing({ ...editing, workoutDate: e.target.value })
                        }
                        style={inputStyle}
                      />
                      <input
                        type="text"
                        value={editing.workoutType}
                        onChange={(e) =>
                          setEditing({ ...editing, workoutType: e.target.value })
                        }
                        placeholder="Workout type"
                        style={inputStyle}
                      />
                    </div>
                    <input
                      type="text"
                      value={editing.notes}
                      onChange={(e) =>
                        setEditing({ ...editing, notes: e.target.value })
                      }
                      placeholder="Notes (optional)"
                      style={inputStyle}
                    />

                    {editing.exercises.map((ex, exIdx) => (
                      <div
                        key={exIdx}
                        style={{
                          padding: "0.65rem",
                          borderRadius: "8px",
                          border: "1px solid #253147",
                          display: "grid",
                          gap: "0.45rem",
                        }}
                      >
                        <div style={{ display: "flex", gap: "0.45rem" }}>
                          <input
                            type="text"
                            value={ex.name}
                            onChange={(e) => {
                              const next = [...editing.exercises];
                              next[exIdx] = { ...ex, name: e.target.value };
                              setEditing({ ...editing, exercises: next });
                            }}
                            placeholder="Exercise name"
                            style={{ ...inputStyle, flex: 1 }}
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const next = editing.exercises.filter(
                                (_, idx) => idx !== exIdx,
                              );
                              setEditing({ ...editing, exercises: next });
                            }}
                            style={dangerBtn}
                          >
                            Remove
                          </button>
                        </div>

                        {ex.sets.map((s, sIdx) => (
                          <div
                            key={sIdx}
                            style={{
                              display: "grid",
                              gridTemplateColumns: "75px 85px 65px 1fr auto",
                              gap: "0.35rem",
                              alignItems: "center",
                            }}
                          >
                            <input
                              type="number"
                              value={s.reps}
                              onChange={(e) => {
                                const next = [...editing.exercises];
                                const sets = [...ex.sets];
                                sets[sIdx] = { ...s, reps: e.target.value };
                                next[exIdx] = { ...ex, sets };
                                setEditing({ ...editing, exercises: next });
                              }}
                              placeholder="Reps"
                              style={inputStyle}
                            />
                            <input
                              type="number"
                              step="0.5"
                              value={s.weight}
                              onChange={(e) => {
                                const next = [...editing.exercises];
                                const sets = [...ex.sets];
                                sets[sIdx] = { ...s, weight: e.target.value };
                                next[exIdx] = { ...ex, sets };
                                setEditing({ ...editing, exercises: next });
                              }}
                              placeholder="Weight"
                              style={inputStyle}
                            />
                            <select
                              value={s.weightUnit}
                              onChange={(e) => {
                                const next = [...editing.exercises];
                                const sets = [...ex.sets];
                                sets[sIdx] = {
                                  ...s,
                                  weightUnit: e.target.value as WeightUnit,
                                };
                                next[exIdx] = { ...ex, sets };
                                setEditing({ ...editing, exercises: next });
                              }}
                              style={inputStyle}
                            >
                              <option value="kg">kg</option>
                              <option value="lb">lb</option>
                            </select>
                            <input
                              type="text"
                              value={s.notes}
                              onChange={(e) => {
                                const next = [...editing.exercises];
                                const sets = [...ex.sets];
                                sets[sIdx] = { ...s, notes: e.target.value };
                                next[exIdx] = { ...ex, sets };
                                setEditing({ ...editing, exercises: next });
                              }}
                              placeholder="Set note"
                              style={inputStyle}
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const next = [...editing.exercises];
                                next[exIdx] = {
                                  ...ex,
                                  sets: ex.sets.filter((_, idx) => idx !== sIdx),
                                };
                                setEditing({ ...editing, exercises: next });
                              }}
                              style={smallBtn}
                            >
                              ×
                            </button>
                          </div>
                        ))}

                        <button
                          type="button"
                          onClick={() => {
                            const next = [...editing.exercises];
                            next[exIdx] = {
                              ...ex,
                              sets: [
                                ...ex.sets,
                                {
                                  reps: "",
                                  weight: "",
                                  weightUnit: "kg",
                                  notes: "",
                                },
                              ],
                            };
                            setEditing({ ...editing, exercises: next });
                          }}
                          style={{ ...smallBtn, justifySelf: "start" }}
                        >
                          + Add set
                        </button>
                      </div>
                    ))}

                    <div style={{ display: "flex", gap: "0.5rem" }}>
                      <button
                        type="button"
                        disabled={busyId === w.id}
                        onClick={saveEdit}
                        style={primaryBtn}
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditing(null)}
                        style={smallBtn}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "0.75rem",
                      }}
                    >
                      <div>
                        <strong>{w.workoutType}</strong>{" "}
                        <span style={{ color: "#93a4bd", fontSize: "0.86rem" }}>
                          · {w.workoutDate} · {w.source}
                        </span>
                      </div>
                      <div style={{ display: "flex", gap: "0.4rem" }}>
                        <button
                          type="button"
                          onClick={() => setEditing(toDraft(w))}
                          style={smallBtn}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={busyId === w.id}
                          onClick={() => deleteWorkout(w.id)}
                          style={dangerBtn}
                        >
                          Delete
                        </button>
                      </div>
                    </div>

                    {w.notes && (
                      <div style={{ color: "#93a4bd", fontSize: "0.85rem" }}>
                        {w.notes}
                      </div>
                    )}

                    <ul
                      style={{
                        margin: 0,
                        paddingLeft: "1.1rem",
                        color: "#cbd5e1",
                        fontSize: "0.86rem",
                      }}
                    >
                      {w.exercises.map((ex) => (
                        <li key={ex.id}>
                          <strong>{ex.canonicalName}:</strong>{" "}
                          {ex.sets
                            .map((s) => {
                              const r = s.reps ?? "?";
                              return s.weight !== null
                                ? `${r}x${s.weight}${s.weightUnit ?? ""}`
                                : `${r} reps`;
                            })
                            .join(", ")}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

const inputStyle = {
  padding: "0.4rem 0.55rem",
  borderRadius: "6px",
  border: "1px solid #253147",
  backgroundColor: "#131a26",
  color: "#e6edf7",
  fontSize: "0.85rem",
} as const;

const primaryBtn = {
  padding: "0.45rem 0.9rem",
  borderRadius: "6px",
  border: "none",
  backgroundColor: "#38bdf8",
  color: "#0b0f17",
  fontWeight: 600,
  cursor: "pointer",
  fontSize: "0.85rem",
} as const;

const smallBtn = {
  padding: "0.35rem 0.65rem",
  borderRadius: "6px",
  border: "1px solid #253147",
  backgroundColor: "transparent",
  color: "#e6edf7",
  cursor: "pointer",
  fontSize: "0.8rem",
} as const;

const dangerBtn = {
  padding: "0.35rem 0.65rem",
  borderRadius: "6px",
  border: "1px solid #253147",
  backgroundColor: "transparent",
  color: "#f87171",
  cursor: "pointer",
  fontSize: "0.8rem",
} as const;
