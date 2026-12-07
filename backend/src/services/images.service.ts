import sharp from "sharp";
import { createHash } from "node:crypto";
import { ApiError } from "../middleware/error-handler.js";
export const MAX_UPLOAD_BYTES = 26 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export type ScanImage = { dataUrl: string; hash: string };
export type OriginalImage = {
  bytes: Buffer;
  contentType: string;
  sha256: string;
};

async function inspectImages<T>(
  files: File[],
  process: (
    pipeline: ReturnType<typeof sharp>,
    bytes: Buffer,
    contentType: string,
  ) => Promise<T>,
): Promise<T[]> {
  if (files.length < 1 || files.length > 5)
    throw new ApiError(
      400,
      "INVALID_IMAGES",
      "Upload between one and five images",
    );
  const images: T[] = [];
  let total = 0;
  for (const file of files) {
    total += file.size;
    if (file.size > MAX_IMAGE_BYTES || total > 24 * 1024 * 1024)
      throw new ApiError(
        413,
        "IMAGE_TOO_LARGE",
        "Maximum 8 MiB per image and 24 MiB combined",
      );
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
      throw new ApiError(
        415,
        "INVALID_IMAGE_TYPE",
        "Only JPEG, PNG and WebP are supported",
      );
    try {
      const bytes = Buffer.from(await file.arrayBuffer());
      const pipeline = sharp(bytes, {
        limitInputPixels: 40000000,
        failOn: "warning",
      });
      const metadata = await pipeline.metadata();
      const expected = {
        "image/jpeg": "jpeg",
        "image/png": "png",
        "image/webp": "webp",
      }[file.type];
      if (metadata.format !== expected || (metadata.pages ?? 1) !== 1)
        throw new Error("Invalid image");
      images.push(await process(pipeline, bytes, file.type));
    } catch {
      throw new ApiError(
        400,
        "INVALID_IMAGE",
        "Image could not be decoded or exceeds pixel limits",
      );
    }
  }
  return images;
}

export async function prepareImages(files: File[]): Promise<ScanImage[]> {
  const images = await inspectImages(files, async (pipeline) => {
    const output = await pipeline
      .rotate()
      .resize({
        width: 2400,
        height: 2400,
        fit: "inside",
        withoutEnlargement: true,
      })
      .jpeg({ quality: 90 })
      .toBuffer();
    return {
      dataUrl: `data:image/jpeg;base64,${output.toString("base64")}`,
      hash: createHash("sha256").update(output).digest("hex"),
    };
  });
  return [...new Map(images.map((image) => [image.hash, image])).values()];
}

export function validateOriginalImages(
  files: File[],
): Promise<OriginalImage[]> {
  return inspectImages(files, async (pipeline, bytes, contentType) => {
    // Read the pixels as well as the header to reject truncated/corrupt files.
    await pipeline.stats();
    return {
      bytes,
      contentType,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
  });
}
