import type { Page, PageOptions } from "../domain/page";
import type { Exercise } from "../domain/exercise";

interface ExerciseRow {
  id: string;
  canonical_name: string;
  muscle_group: string | null;
  equipment: string | null;
  created_at: string;
}

function toExercise(row: ExerciseRow): Exercise {
  return {
    id: row.id,
    canonicalName: row.canonical_name,
    muscleGroup: row.muscle_group,
    equipment: row.equipment,
    createdAt: row.created_at,
  };
}

export interface ListExercisesOptions extends PageOptions {
  search?: string;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

export function exercisesRepository(db: D1Database) {
  return {
    async list(options: ListExercisesOptions): Promise<Page<Exercise>> {
      const search = options.search?.trim();
      const where = search ? "WHERE canonical_name LIKE ? ESCAPE '\\'" : "";
      const params = search ? [`%${escapeLike(search)}%`] : [];

      const [rows, count] = await db.batch<ExerciseRow>([
        db
          .prepare(
            `SELECT id, canonical_name, muscle_group, equipment, created_at
             FROM exercises ${where}
             ORDER BY canonical_name COLLATE NOCASE
             LIMIT ? OFFSET ?`,
          )
          .bind(...params, options.limit, options.offset),
        db
          .prepare(`SELECT COUNT(*) AS total FROM exercises ${where}`)
          .bind(...params),
      ]);

      const totalRow = count?.results[0] as { total: number } | undefined;
      return {
        items: (rows?.results ?? []).map(toExercise),
        total: totalRow?.total ?? 0,
      };
    },
  };
}
