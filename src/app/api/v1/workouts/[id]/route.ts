import { NextResponse } from "next/server";
import { z } from "zod";
import { createNeonDb } from "../../../../../db/neon/client";
import { neonWorkoutsRepository } from "../../../../../db/neon/workouts";
import { requireApprovedUser } from "../../../../../lib/auth/access";

const patchSetSchema = z.object({
  reps: z.number().int().min(0).max(100_000).nullable().optional(),
  weight: z.number().min(0).max(1_000_000).nullable().optional(),
  weightUnit: z.enum(["kg", "lb"]).nullable().optional(),
  rpe: z.number().min(1).max(10).nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
});

const patchExerciseSchema = z.object({
  name: z.string().trim().min(1).max(200),
  muscleGroup: z.string().trim().min(1).max(100).nullable().optional(),
  equipment: z.string().trim().min(1).max(100).nullable().optional(),
  sets: z.array(patchSetSchema).max(100),
});

const patchWorkoutSchema = z
  .object({
    workoutDate: z.iso.date().optional(),
    workoutType: z.string().trim().min(1).max(100).optional(),
    notes: z.string().max(2000).nullable().optional(),
    exercises: z.array(patchExerciseSchema).max(50).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "Provide at least one field to update.",
  });

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireApprovedUser();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { id } = await context.params;
  const db = createNeonDb();
  const workout = await neonWorkoutsRepository(db).getById(
    auth.ctx.user.id,
    id,
  );
  if (!workout) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  return NextResponse.json(workout);
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireApprovedUser();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const body = await request.json().catch(() => null);
  const parsed = patchWorkoutSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_body", details: parsed.error.issues },
      { status: 400 },
    );
  }

  const { id } = await context.params;
  const db = createNeonDb();
  const repo = neonWorkoutsRepository(db);
  const existing = await repo.getById(auth.ctx.user.id, id);
  if (!existing) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const exercises = parsed.data.exercises
    ? parsed.data.exercises.map((ex) => ({
        name: ex.name,
        muscleGroup: ex.muscleGroup ?? null,
        equipment: ex.equipment ?? null,
        sets: ex.sets.map((s) => ({
          reps: s.reps ?? null,
          weight: s.weight ?? null,
          weightUnit: s.weightUnit ?? null,
          rpe: s.rpe ?? null,
          notes: s.notes ?? null,
        })),
      }))
    : existing.exercises.map((ex) => ({
        name: ex.canonicalName,
        muscleGroup: ex.muscleGroup,
        equipment: ex.equipment,
        sets: ex.sets.map((s) => ({
          reps: s.reps,
          weight: s.weight,
          weightUnit: s.weightUnit,
          rpe: s.rpe ?? null,
          notes: s.notes,
        })),
      }));

  const updated = await repo.replaceById(auth.ctx.user.id, id, {
    workoutDate: parsed.data.workoutDate ?? existing.workoutDate,
    workoutType: parsed.data.workoutType ?? existing.workoutType,
    notes:
      parsed.data.notes !== undefined ? parsed.data.notes : existing.notes,
    exercises,
  });

  if (!updated) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  return NextResponse.json(updated);
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireApprovedUser();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { id } = await context.params;
  const db = createNeonDb();
  const deleted = await neonWorkoutsRepository(db).deleteById(
    auth.ctx.user.id,
    id,
  );
  if (!deleted) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  return NextResponse.json({ id, deleted: true });
}
