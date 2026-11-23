import { z } from "zod";

const areaName = z
  .string()
  .refine((value) => !/[\p{Cc}\p{Cs}]/u.test(value), {
    message: "Name must contain valid text without control characters",
  })
  .trim()
  .min(1)
  .max(120);

export const createAreaSchema = z.object({ name: areaName }).strict();
export const updateAreaSchema = z
  .object({ name: areaName.optional(), archived: z.boolean().optional() })
  .strict()
  .refine((value) => value.name !== undefined || value.archived !== undefined, {
    message: "Provide name or archived",
  });

export type AreaUpdate = z.infer<typeof updateAreaSchema>;
