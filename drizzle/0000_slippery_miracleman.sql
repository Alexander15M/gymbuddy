CREATE TABLE "app_users" (
	"user_id" text PRIMARY KEY NOT NULL,
	"email" text,
	"display_name" text,
	"access_status" text DEFAULT 'pending' NOT NULL,
	"invite_code_used" text,
	"preferred_unit" text DEFAULT 'kg' NOT NULL,
	"timezone_offset_minutes" integer DEFAULT -240 NOT NULL,
	"telegram_user_id" bigint,
	"telegram_chat_id" bigint,
	"telegram_username" text,
	"telegram_linked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_users_telegram_user_id_unique" UNIQUE("telegram_user_id"),
	CONSTRAINT "app_users_telegram_chat_id_unique" UNIQUE("telegram_chat_id")
);
--> statement-breakpoint
CREATE TABLE "exercises" (
	"id" uuid PRIMARY KEY NOT NULL,
	"canonical_name" text NOT NULL,
	"muscle_group" text,
	"equipment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "health_daily_metrics" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"metric_date" date NOT NULL,
	"body_weight_kg" double precision,
	"steps" integer,
	"active_energy_kcal" double precision,
	"sleep_duration_minutes" integer,
	"resting_hr_bpm" double precision,
	"hrv_ms" double precision,
	"source" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "health_sync_tokens" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"label" text NOT NULL,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "health_sync_tokens_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "health_workouts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"external_id" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"duration_minutes" double precision,
	"active_calories_kcal" double precision,
	"activity_type" text,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inbox_messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" text,
	"telegram_update_id" bigint NOT NULL,
	"chat_id" bigint,
	"message_id" bigint NOT NULL,
	"bot_message_id" bigint,
	"workout_id" uuid,
	"status" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "inbox_messages_telegram_update_id_unique" UNIQUE("telegram_update_id")
);
--> statement-breakpoint
CREATE TABLE "telegram_link_tokens" (
	"token" text PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"user_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "telegram_sessions" (
	"chat_id" bigint PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"last_workout_id" uuid,
	"pending_clarification_text" text,
	"pending_clarification_date" text,
	"pending_target_workout_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workout_exercises" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workout_id" uuid NOT NULL,
	"exercise_id" uuid NOT NULL,
	"position" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workout_sets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workout_exercise_id" uuid NOT NULL,
	"set_number" integer NOT NULL,
	"reps" integer,
	"weight" double precision,
	"weight_unit" text,
	"notes" text
);
--> statement-breakpoint
CREATE TABLE "workouts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"workout_date" date NOT NULL,
	"workout_type" text NOT NULL,
	"notes" text,
	"source" text DEFAULT 'api' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "health_daily_metrics" ADD CONSTRAINT "health_daily_metrics_user_id_app_users_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "health_sync_tokens" ADD CONSTRAINT "health_sync_tokens_user_id_app_users_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "health_workouts" ADD CONSTRAINT "health_workouts_user_id_app_users_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_messages" ADD CONSTRAINT "inbox_messages_user_id_app_users_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("user_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_messages" ADD CONSTRAINT "inbox_messages_workout_id_workouts_id_fk" FOREIGN KEY ("workout_id") REFERENCES "public"."workouts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "telegram_link_tokens" ADD CONSTRAINT "telegram_link_tokens_user_id_app_users_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "telegram_sessions" ADD CONSTRAINT "telegram_sessions_user_id_app_users_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "telegram_sessions" ADD CONSTRAINT "telegram_sessions_last_workout_id_workouts_id_fk" FOREIGN KEY ("last_workout_id") REFERENCES "public"."workouts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "telegram_sessions" ADD CONSTRAINT "telegram_sessions_pending_target_workout_id_workouts_id_fk" FOREIGN KEY ("pending_target_workout_id") REFERENCES "public"."workouts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workout_exercises" ADD CONSTRAINT "workout_exercises_workout_id_workouts_id_fk" FOREIGN KEY ("workout_id") REFERENCES "public"."workouts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workout_exercises" ADD CONSTRAINT "workout_exercises_exercise_id_exercises_id_fk" FOREIGN KEY ("exercise_id") REFERENCES "public"."exercises"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workout_sets" ADD CONSTRAINT "workout_sets_workout_exercise_id_workout_exercises_id_fk" FOREIGN KEY ("workout_exercise_id") REFERENCES "public"."workout_exercises"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workouts" ADD CONSTRAINT "workouts_user_id_app_users_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_exercises_canonical_name_lower" ON "exercises" USING btree (lower("canonical_name"));--> statement-breakpoint
CREATE UNIQUE INDEX "idx_health_daily_user_date_source" ON "health_daily_metrics" USING btree ("user_id","metric_date","source");--> statement-breakpoint
CREATE INDEX "idx_health_sync_tokens_user_id" ON "health_sync_tokens" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_health_workouts_user_source_ext" ON "health_workouts" USING btree ("user_id","source","external_id");--> statement-breakpoint
CREATE INDEX "idx_health_workouts_user_started" ON "health_workouts" USING btree ("user_id","started_at");--> statement-breakpoint
CREATE INDEX "idx_inbox_messages_expires_at" ON "inbox_messages" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "idx_inbox_messages_chat_bot_msg" ON "inbox_messages" USING btree ("chat_id","bot_message_id");--> statement-breakpoint
CREATE INDEX "idx_inbox_messages_chat_msg" ON "inbox_messages" USING btree ("chat_id","message_id");--> statement-breakpoint
CREATE INDEX "idx_telegram_link_tokens_user_id" ON "telegram_link_tokens" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_telegram_link_tokens_code" ON "telegram_link_tokens" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_workout_exercises_workout_pos" ON "workout_exercises" USING btree ("workout_id","position");--> statement-breakpoint
CREATE INDEX "idx_workout_exercises_workout_id" ON "workout_exercises" USING btree ("workout_id");--> statement-breakpoint
CREATE INDEX "idx_workout_exercises_exercise_id" ON "workout_exercises" USING btree ("exercise_id");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_workout_sets_we_set_num" ON "workout_sets" USING btree ("workout_exercise_id","set_number");--> statement-breakpoint
CREATE INDEX "idx_workout_sets_workout_exercise_id" ON "workout_sets" USING btree ("workout_exercise_id");--> statement-breakpoint
CREATE INDEX "idx_workouts_user_date" ON "workouts" USING btree ("user_id","workout_date");--> statement-breakpoint
CREATE INDEX "idx_workouts_user_type" ON "workouts" USING btree ("user_id","workout_type");