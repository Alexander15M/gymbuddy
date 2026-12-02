import { z } from "zod";

const setSchema = z
  .object({
    reps: z.number().int().min(0).max(100_000).nullable().optional(),
    weight: z.number().min(0).max(1_000_000).nullable().optional(),
    weightUnit: z.enum(["kg", "lb"]).nullable().optional(),
    notes: z.string().max(500).nullable().optional(),
  })
  .strict()
  .superRefine((set, ctx) => {
    if (set.weightUnit != null && set.weight == null) {
      ctx.addIssue({
        code: "custom",
        path: ["weight"],
        message: "weight is required when weightUnit is set.",
      });
    }
  });

const exerciseSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    muscleGroup: z.string().trim().min(1).max(100).nullable().optional(),
    equipment: z.string().trim().min(1).max(100).nullable().optional(),
    sets: z.array(setSchema).max(100).default([]),
  })
  .strict();

export const createWorkoutSchema = z
  .object({
    workoutDate: z.iso.date(),
    workoutType: z.string().trim().min(1).max(100),
    notes: z.string().max(2000).nullable().optional(),
    exercises: z.array(exerciseSchema).max(50).default([]),
  })
  .strict();

export const updateWorkoutSchema = z
  .object({
    workoutDate: z.iso.date().optional(),
    workoutType: z.string().trim().min(1).max(100).optional(),
    notes: z.string().max(2000).nullable().optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, {
    message: "Provide at least one field to update.",
  });

export const listWorkoutsQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).optional(),
    offset: z.coerce.number().int().min(0).optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    type: z.string().trim().min(1).max(100).optional(),
  })
  .strict()
  .refine((query) => !query.from || !query.to || query.from <= query.to, {
    message: "`from` must not be after `to`.",
    path: ["from"],
  });

export const listExercisesQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).optional(),
    offset: z.coerce.number().int().min(0).optional(),
    search: z.string().trim().min(1).max(100).optional(),
  })
  .strict();

const telegramUserSchema = z.object({
  id: z.number().int(),
  username: z.string().optional(),
});

const telegramChatSchema = z.object({
  id: z.number().int(),
});

const telegramMessageSchema = z.object({
  message_id: z.number().int(),
  from: telegramUserSchema.optional(),
  chat: telegramChatSchema,
  date: z.number().int().optional(),
  text: z.string().optional(),
  reply_to_message: z
    .object({
      message_id: z.number().int(),
    })
    .optional(),
});

const telegramSenderOnlySchema = z.object({
  from: telegramUserSchema.optional(),
});

export const telegramUpdateSchema = z.object({
  update_id: z.number().int(),
  message: telegramMessageSchema.optional(),
  edited_message: telegramSenderOnlySchema.optional(),
  channel_post: telegramSenderOnlySchema.optional(),
  edited_channel_post: telegramSenderOnlySchema.optional(),
  callback_query: telegramSenderOnlySchema.optional(),
  my_chat_member: telegramSenderOnlySchema.optional(),
  chat_member: telegramSenderOnlySchema.optional(),
});

export type CreateWorkoutBody = z.infer<typeof createWorkoutSchema>;
export type UpdateWorkoutBody = z.infer<typeof updateWorkoutSchema>;
export type TelegramUpdateBody = z.infer<typeof telegramUpdateSchema>;
