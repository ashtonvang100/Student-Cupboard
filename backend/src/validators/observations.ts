import { z } from "zod";
import { MAX_INTEGER } from "./common.js";
import { uuidSchema } from "./scans.js";

export type ScannerResult = Record<string, unknown>;

function isObject(value: unknown): value is ScannerResult {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// PostgreSQL JSONB rejects null characters and unpaired UTF-16 surrogates.
const invalidJsonText = /[\u0000\uD800-\uDFFF]/u;
function isJsonValue(value: unknown, depth: number): boolean {
  if (depth > 32) return false;
  if (typeof value === "string") return !invalidJsonText.test(value);
  if (typeof value === "number") return Number.isFinite(value);
  if (value === null || typeof value === "boolean") return true;
  if (Array.isArray(value))
    return value.every((item) => isJsonValue(item, depth + 1));
  return (
    isObject(value) &&
    Object.entries(value).every(
      ([key, item]) =>
        !invalidJsonText.test(key) && isJsonValue(item, depth + 1),
    )
  );
}

export const observationSchema = z
  .object({
    observedAt: z.iso
      .datetime({ offset: true })
      .refine(
        (value) =>
          /:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
          Number.isFinite(Date.parse(value)) &&
          new Date(value).getUTCFullYear() >= 1 &&
          new Date(value).getUTCFullYear() <= 9999,
        {
          message:
            "Use a timestamp with seconds and up to three fractional digits",
        },
      )
      .transform((value) => new Date(value)),
    areaId: uuidSchema.nullable().optional(),
    sessionId: uuidSchema.nullable().optional(),
    candidateProductId: z
      .number()
      .int()
      .min(1)
      .max(MAX_INTEGER)
      .nullable()
      .optional(),
    identityConfidence: z.number().min(0).max(1).nullable().optional(),
    scannerResult: z.custom<ScannerResult>(
      (value) => isObject(value) && isJsonValue(value, 0),
      {
        message:
          "Must be a JSON object with valid text, finite numbers, and at most 32 levels of nesting",
      },
    ),
  })
  .strict()
  .refine((value) => !value.sessionId || value.areaId, {
    path: ["areaId"],
    message: "areaId is required with sessionId",
  });

export const observationFilters = ["areaId", "sessionId", "productId"] as const;
export type ObservationFilters = Partial<
  Record<"areaId" | "sessionId", string>
> & {
  productId?: number;
};
