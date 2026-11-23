import { z } from "zod";
import { uuidSchema } from "./scans.js";

export const sessionStatusSchema = z.enum(["open", "closed"]);
export type SessionStatus = z.infer<typeof sessionStatusSchema>;

export const createSessionSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("full") }).strict(),
  z
    .object({ mode: z.literal("individual"), areaIds: z.tuple([uuidSchema]) })
    .strict(),
]);
