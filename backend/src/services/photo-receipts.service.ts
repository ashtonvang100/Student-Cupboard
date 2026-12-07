import { and, asc, eq, sql } from "drizzle-orm";
import type { Database } from "../db/index.js";
import {
  inventoryPhotoReceipts,
  inventoryReceiptPhotos,
  inventoryScanSessions,
  inventorySessionAreas,
} from "../db/schema.js";
import { ApiError } from "../middleware/error-handler.js";
import type { OriginalImage } from "./images.service.js";

const receipts = inventoryPhotoReceipts;
const photos = inventoryReceiptPhotos;
type Receipt = typeof receipts.$inferSelect;

async function listPhotos(db: Pick<Database, "select">, receiptId: string) {
  return db
    .select({
      position: photos.position,
      contentType: photos.contentType,
      size: sql<number>`octet_length(${photos.bytes})`,
      sha256: photos.sha256,
    })
    .from(photos)
    .where(eq(photos.receiptId, receiptId))
    .orderBy(asc(photos.position));
}

function present(
  { id, areaId, sessionId, createdAt }: Receipt,
  files: Awaited<ReturnType<typeof listPhotos>>,
) {
  return { id, areaId, sessionId, createdAt, photos: files };
}

export class PhotoReceiptsService {
  constructor(private db: Database) {}

  create(input: {
    actorId: string;
    key: string;
    areaId: string;
    sessionId: string;
    images: OriginalImage[];
  }) {
    const { actorId, key, areaId, sessionId, images } = input;
    return this.db.transaction(async (tx) => {
      const lock = JSON.stringify(["photo_receipts", actorId, key]);
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${lock}, 0))`,
      );
      const [existing] = await tx
        .select()
        .from(receipts)
        .where(
          and(eq(receipts.actorId, actorId), eq(receipts.idempotencyKey, key)),
        );
      if (existing) {
        const stored = await listPhotos(tx, existing.id);
        if (
          existing.areaId !== areaId ||
          existing.sessionId !== sessionId ||
          stored.length !== images.length ||
          stored.some(
            (photo, i) =>
              photo.sha256 !== images[i]?.sha256 ||
              photo.contentType !== images[i]?.contentType,
          )
        ) {
          throw new ApiError(
            409,
            "IDEMPOTENCY_CONFLICT",
            "Submission ID was already used for different photos or a different session or area",
          );
        }
        return { receipt: present(existing, stored), created: false };
      }

      // Serialize against the existing session close operation until the receipt commits.
      const [session] = await tx
        .select()
        .from(inventoryScanSessions)
        .where(eq(inventoryScanSessions.id, sessionId))
        .for("share");
      if (!session)
        throw new ApiError(
          404,
          "SESSION_NOT_FOUND",
          "Inventory scan session not found",
        );
      if (session.actorId !== actorId)
        throw new ApiError(
          403,
          "FORBIDDEN",
          "Only the session owner can submit photos",
        );
      if (session.closedAt)
        throw new ApiError(
          409,
          "SESSION_CLOSED",
          "Inventory scan session is closed",
        );

      const [member] = await tx
        .select({ areaId: inventorySessionAreas.areaId })
        .from(inventorySessionAreas)
        .where(
          and(
            eq(inventorySessionAreas.sessionId, sessionId),
            eq(inventorySessionAreas.areaId, areaId),
          ),
        );
      if (!member)
        throw new ApiError(
          409,
          "AREA_NOT_IN_SESSION",
          "Storage area is outside this session",
        );

      // Store original file bytes with the receipt in one durable database commit.
      await tx.execute(sql`set local synchronous_commit = on`);
      const [receipt] = await tx
        .insert(receipts)
        .values({ actorId, idempotencyKey: key, areaId, sessionId })
        .returning();
      await tx.insert(photos).values(
        images.map((image, i) => ({
          ...image,
          receiptId: receipt!.id,
          position: i + 1,
        })),
      );
      return {
        receipt: present(receipt!, await listPhotos(tx, receipt!.id)),
        created: true,
      };
    });
  }

  async get(receiptId: string) {
    const [receipt] = await this.db
      .select()
      .from(receipts)
      .where(eq(receipts.id, receiptId));
    if (!receipt)
      throw new ApiError(404, "RECEIPT_NOT_FOUND", "Photo receipt not found");
    return present(receipt, await listPhotos(this.db, receiptId));
  }

  async getPhoto(receiptId: string, position: number) {
    const [photo] = await this.db
      .select({ contentType: photos.contentType, bytes: photos.bytes })
      .from(photos)
      .where(
        and(eq(photos.receiptId, receiptId), eq(photos.position, position)),
      );
    if (!photo)
      throw new ApiError(404, "PHOTO_NOT_FOUND", "Saved photo not found");
    return photo;
  }
}
