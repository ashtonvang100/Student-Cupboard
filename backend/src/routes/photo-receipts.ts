import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { StaffEnv } from "../middleware/auth.js";
import { ApiError } from "../middleware/error-handler.js";
import {
  MAX_UPLOAD_BYTES,
  validateOriginalImages,
} from "../services/images.service.js";
import type { PhotoReceiptsService } from "../services/photo-receipts.service.js";
import { id, keys } from "../validators/common.js";
import { parse, uuidSchema } from "../validators/scans.js";

export const photoReceiptsPath = "/api/inventory/photo-receipts";

export function photoReceiptRoutes(service: PhotoReceiptsService) {
  const router = new Hono<StaffEnv>();
  router.post(
    "/",
    bodyLimit({
      maxSize: MAX_UPLOAD_BYTES,
      onError: () => {
        throw new ApiError(
          413,
          "BODY_TOO_LARGE",
          "Photo upload exceeds 26 MiB",
        );
      },
    }),
    async (c) => {
      keys(c.req.query(), []);
      const key = parse(
        uuidSchema,
        c.req.header("Idempotency-Key"),
      ).toLowerCase();
      if (!c.req.header("content-type")?.startsWith("multipart/form-data;"))
        throw new ApiError(
          415,
          "UNSUPPORTED_MEDIA_TYPE",
          "Use multipart/form-data with images, areaId, and sessionId",
        );
      let form: FormData;
      try {
        form = await c.req.raw.formData();
      } catch {
        throw new ApiError(400, "VALIDATION_ERROR", "Invalid multipart form");
      }
      if (
        [...form.keys()].some(
          (field) => !["images", "areaId", "sessionId"].includes(field),
        ) ||
        form.getAll("areaId").length !== 1 ||
        form.getAll("sessionId").length !== 1
      )
        throw new ApiError(
          400,
          "VALIDATION_ERROR",
          "Provide images, one areaId, and one sessionId",
        );
      const areaId = parse(uuidSchema, form.get("areaId")).toLowerCase();
      const sessionId = parse(uuidSchema, form.get("sessionId")).toLowerCase();
      const files = form.getAll("images");
      if (files.some((file) => !(file instanceof File)))
        throw new ApiError(400, "INVALID_IMAGES", "images must contain files");
      const images = await validateOriginalImages(files as File[]);
      const { receipt, created } = await service.create({
        actorId: c.get("staff").id,
        key,
        areaId,
        sessionId,
        images,
      });
      c.header("Location", `${photoReceiptsPath}/${receipt.id}`);
      c.header("Cache-Control", "no-store");
      return c.json({ data: receipt }, created ? 201 : 200);
    },
  );

  router.get("/:receiptId", async (c) => {
    keys(c.req.query(), []);
    c.header("Cache-Control", "no-store");
    return c.json({
      data: await service.get(parse(uuidSchema, c.req.param("receiptId"))),
    });
  });
  router.get("/:receiptId/photos/:position", async (c) => {
    keys(c.req.query(), []);
    const photo = await service.getPhoto(
      parse(uuidSchema, c.req.param("receiptId")),
      id(c.req.param("position")),
    );
    return c.body(new Uint8Array(photo.bytes), 200, {
      "Content-Type": photo.contentType,
      "Cache-Control": "no-store",
    });
  });
  return router;
}
