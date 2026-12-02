import { sql } from "drizzle-orm";
import {
  bigint,
  date,
  doublePrecision,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/** Application profile, invite-gate status, and Telegram link metadata per Neon Auth user. */
export const appUsers = pgTable("app_users", {
  userId: text("user_id").primaryKey(),
  email: text("email"),
  displayName: text("display_name"),
  accessStatus: text("access_status")
    .$type<"pending" | "approved" | "revoked">()
    .notNull()
    .default("pending"),
  inviteCodeUsed: text("invite_code_used"),
  preferredUnit: text("preferred_unit")
    .$type<"kg" | "lb">()
    .notNull()
    .default("kg"),
  timezoneOffsetMinutes: integer("timezone_offset_minutes")
    .notNull()
    .default(-240),
  telegramUserId: bigint("telegram_user_id", { mode: "number" }).unique(),
  telegramChatId: bigint("telegram_chat_id", { mode: "number" }).unique(),
  telegramUsername: text("telegram_username"),
  telegramLinkedAt: timestamp("telegram_linked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** One-time deep-link tokens and 6-digit codes for linking a webapp user to Telegram. */
export const telegramLinkTokens = pgTable(
  "telegram_link_tokens",
  {
    token: text("token").primaryKey(),
    code: text("code").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => appUsers.userId, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_telegram_link_tokens_user_id").on(table.userId),
    index("idx_telegram_link_tokens_code").on(table.code),
  ],
);

/** Workout header records scoped to a user. */
export const workouts = pgTable(
  "workouts",
  {
    id: uuid("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => appUsers.userId, { onDelete: "cascade" }),
    workoutDate: date("workout_date", { mode: "string" }).notNull(),
    workoutType: text("workout_type").notNull(),
    notes: text("notes"),
    source: text("source")
      .$type<"api" | "telegram" | "web">()
      .notNull()
      .default("api"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_workouts_user_date").on(table.userId, table.workoutDate),
    index("idx_workouts_user_type").on(table.userId, table.workoutType),
  ],
);

/** Shared canonical exercise catalog. */
export const exercises = pgTable(
  "exercises",
  {
    id: uuid("id").primaryKey(),
    canonicalName: text("canonical_name").notNull(),
    muscleGroup: text("muscle_group"),
    equipment: text("equipment"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("idx_exercises_canonical_name_lower").on(
      sql`lower(${table.canonicalName})`,
    ),
  ],
);

/** Ordered exercises within a workout. */
export const workoutExercises = pgTable(
  "workout_exercises",
  {
    id: uuid("id").primaryKey(),
    workoutId: uuid("workout_id")
      .notNull()
      .references(() => workouts.id, { onDelete: "cascade" }),
    exerciseId: uuid("exercise_id")
      .notNull()
      .references(() => exercises.id, { onDelete: "restrict" }),
    position: integer("position").notNull(),
  },
  (table) => [
    uniqueIndex("idx_workout_exercises_workout_pos").on(
      table.workoutId,
      table.position,
    ),
    index("idx_workout_exercises_workout_id").on(table.workoutId),
    index("idx_workout_exercises_exercise_id").on(table.exerciseId),
  ],
);

/** Individual sets within a workout exercise (nullable reps/weight preserved). */
export const workoutSets = pgTable(
  "workout_sets",
  {
    id: uuid("id").primaryKey(),
    workoutExerciseId: uuid("workout_exercise_id")
      .notNull()
      .references(() => workoutExercises.id, { onDelete: "cascade" }),
    setNumber: integer("set_number").notNull(),
    reps: integer("reps"),
    weight: doublePrecision("weight"),
    weightUnit: text("weight_unit").$type<"kg" | "lb">(),
    rpe: doublePrecision("rpe"),
    notes: text("notes"),
  },
  (table) => [
    uniqueIndex("idx_workout_sets_we_set_num").on(
      table.workoutExerciseId,
      table.setNumber,
    ),
    index("idx_workout_sets_workout_exercise_id").on(table.workoutExerciseId),
  ],
);

/** Telegram webhook idempotency and reply-target mapping with retention TTL. */
export const inboxMessages = pgTable(
  "inbox_messages",
  {
    id: uuid("id").primaryKey(),
    userId: text("user_id").references(() => appUsers.userId, {
      onDelete: "set null",
    }),
    telegramUpdateId: bigint("telegram_update_id", { mode: "number" })
      .notNull()
      .unique(),
    chatId: bigint("chat_id", { mode: "number" }),
    messageId: bigint("message_id", { mode: "number" }).notNull(),
    botMessageId: bigint("bot_message_id", { mode: "number" }),
    workoutId: uuid("workout_id").references(() => workouts.id, {
      onDelete: "set null",
    }),
    status: text("status")
      .$type<"processing" | "processed" | "failed">()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    index("idx_inbox_messages_expires_at").on(table.expiresAt),
    index("idx_inbox_messages_chat_bot_msg").on(
      table.chatId,
      table.botMessageId,
    ),
    index("idx_inbox_messages_chat_msg").on(table.chatId, table.messageId),
  ],
);

/** Per-chat session state for clarification follow-ups and last-workout targeting. */
export const telegramSessions = pgTable("telegram_sessions", {
  chatId: bigint("chat_id", { mode: "number" }).primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => appUsers.userId, { onDelete: "cascade" }),
  lastWorkoutId: uuid("last_workout_id").references(() => workouts.id, {
    onDelete: "set null",
  }),
  pendingClarificationText: text("pending_clarification_text"),
  pendingClarificationDate: text("pending_clarification_date"),
  pendingTargetWorkoutId: uuid("pending_target_workout_id").references(
    () => workouts.id,
    { onDelete: "set null" },
  ),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** Daily Apple Health / Google Health Connect metrics synced per user. */
export const healthDailyMetrics = pgTable(
  "health_daily_metrics",
  {
    id: uuid("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => appUsers.userId, { onDelete: "cascade" }),
    metricDate: date("metric_date", { mode: "string" }).notNull(),
    bodyWeightKg: doublePrecision("body_weight_kg"),
    steps: integer("steps"),
    activeEnergyKcal: doublePrecision("active_energy_kcal"),
    sleepDurationMinutes: integer("sleep_duration_minutes"),
    restingHrBpm: doublePrecision("resting_hr_bpm"),
    hrvMs: doublePrecision("hrv_ms"),
    source: text("source")
      .$type<"apple_health" | "google_health" | "manual">()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("idx_health_daily_user_date_source").on(
      table.userId,
      table.metricDate,
      table.source,
    ),
  ],
);

/** Individual workouts pushed from Apple Health / Google Health Connect. */
export const healthWorkouts = pgTable(
  "health_workouts",
  {
    id: uuid("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => appUsers.userId, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    durationMinutes: doublePrecision("duration_minutes"),
    activeCaloriesKcal: doublePrecision("active_calories_kcal"),
    activityType: text("activity_type"),
    source: text("source")
      .$type<"apple_health" | "google_health" | "manual">()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("idx_health_workouts_user_source_ext").on(
      table.userId,
      table.source,
      table.externalId,
    ),
    index("idx_health_workouts_user_started").on(table.userId, table.startedAt),
  ],
);

/** Hashed bearer tokens for authenticating iOS Shortcuts / Health Auto Export webhooks. */
export const healthSyncTokens = pgTable(
  "health_sync_tokens",
  {
    id: uuid("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => appUsers.userId, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    label: text("label").notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("idx_health_sync_tokens_user_id").on(table.userId)],
);

/** Grounded AI coach conversation history with 30-day retention TTL. */
export const chatMessages = pgTable(
  "chat_messages",
  {
    id: uuid("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => appUsers.userId, { onDelete: "cascade" }),
    role: text("role").$type<"user" | "assistant">().notNull(),
    content: text("content").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    index("idx_chat_messages_user_created").on(table.userId, table.createdAt),
    index("idx_chat_messages_expires_at").on(table.expiresAt),
  ],
);
