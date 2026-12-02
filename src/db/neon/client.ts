import { neon } from "@neondatabase/serverless";
import { drizzle, type NeonHttpDatabase } from "drizzle-orm/neon-http";
import * as schema from "./schema";

export type NeonDatabase = NeonHttpDatabase<typeof schema>;

/** Create a Drizzle client backed by Neon's HTTP serverless driver. */
export function createNeonDb(databaseUrl = process.env.DATABASE_URL): NeonDatabase {
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is not configured");
  }
  const sql = neon(databaseUrl);
  return drizzle(sql, { schema });
}
