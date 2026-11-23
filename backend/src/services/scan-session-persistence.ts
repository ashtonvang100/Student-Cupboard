import { and, asc, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { Database } from "../db/index.js";
import {
  inventoryAreas,
  inventoryScanSessions,
  inventorySessionAreas,
} from "../db/schema.js";
import { ApiError } from "../middleware/error-handler.js";
import type { Pagination } from "../validators/common.js";
import type { SessionStatus } from "../validators/scan-sessions.js";

type SessionInput = { actorId: string; idempotencyKey: string } & (
  { mode: "full"; areaId?: never } | { mode: "individual"; areaId: string }
);

async function sessionAreaIds(db: Pick<Database, "select">, sessionId: string) {
  const members = await db
    .select({ areaId: inventorySessionAreas.areaId })
    .from(inventorySessionAreas)
    .where(eq(inventorySessionAreas.sessionId, sessionId))
    .orderBy(asc(inventorySessionAreas.areaId));
  return members.map((member) => member.areaId);
}

export function createInventoryScanSession(
  db: Pick<Database, "transaction">,
  input: SessionInput,
) {
  const { actorId, idempotencyKey, mode } = input;
  return db.transaction(async (tx) => {
    const [session] = await tx
      .insert(inventoryScanSessions)
      .values({ actorId, idempotencyKey, mode })
      .onConflictDoNothing({
        target: [
          inventoryScanSessions.actorId,
          inventoryScanSessions.idempotencyKey,
        ],
      })
      .returning();

    if (!session) {
      const [existing] = await tx
        .select()
        .from(inventoryScanSessions)
        .where(
          and(
            eq(inventoryScanSessions.actorId, actorId),
            eq(inventoryScanSessions.idempotencyKey, idempotencyKey),
          ),
        );
      if (!existing)
        throw new Error("Conflicting inventory scan session is missing");

      const areaIds = await sessionAreaIds(tx, existing.id);
      if (
        existing.mode !== mode ||
        (input.mode === "individual" &&
          areaIds[0] !== input.areaId.toLowerCase())
      ) {
        throw new ApiError(
          409,
          "IDEMPOTENCY_CONFLICT",
          "Key was already used for a different session request",
        );
      }
      return { session: existing, areaIds, created: false };
    }

    if (input.mode === "individual") {
      const [area] = await tx
        .select()
        .from(inventoryAreas)
        .where(eq(inventoryAreas.id, input.areaId))
        .for("share");
      if (!area)
        throw new ApiError(404, "AREA_NOT_FOUND", "Inventory area not found");
      if (area.archivedAt)
        throw new ApiError(409, "AREA_ARCHIVED", "Inventory area is archived");
      await tx
        .insert(inventorySessionAreas)
        .values({ sessionId: session.id, areaId: area.id });
      return { session, areaIds: [area.id], created: true };
    }

    // One statement snapshots the active registry and materializes the full manifest.
    const members = await tx
      .insert(inventorySessionAreas)
      .select(
        tx
          .select({
            sessionId: sql<string>`${session.id}::uuid`.as("session_id"),
            areaId: inventoryAreas.id,
          })
          .from(inventoryAreas)
          .where(isNull(inventoryAreas.archivedAt)),
      )
      .returning({ areaId: inventorySessionAreas.areaId });
    if (!members.length)
      throw new ApiError(
        409,
        "NO_ACTIVE_AREAS",
        "No active inventory areas are registered",
      );
    return {
      session,
      areaIds: members.map((member) => member.areaId).sort(),
      created: true,
    };
  });
}

export class ScanSessionsService {
  constructor(private db: Database) {}

  create(input: SessionInput) {
    return createInventoryScanSession(this.db, input);
  }

  list(page: Pagination, status?: SessionStatus) {
    const { closedAt, createdAt, id } = inventoryScanSessions;
    return this.db
      .select()
      .from(inventoryScanSessions)
      .where(
        status === "open"
          ? isNull(closedAt)
          : status === "closed"
            ? isNotNull(closedAt)
            : undefined,
      )
      .orderBy(desc(createdAt), desc(id))
      .limit(page.limit + 1)
      .offset(page.offset);
  }

  async get(sessionId: string) {
    const [session] = await this.db
      .select()
      .from(inventoryScanSessions)
      .where(eq(inventoryScanSessions.id, sessionId));
    if (!session)
      throw new ApiError(
        404,
        "SESSION_NOT_FOUND",
        "Inventory scan session not found",
      );
    return { session, areaIds: await sessionAreaIds(this.db, session.id) };
  }

  close(sessionId: string, actorId: string) {
    return this.db.transaction(async (tx) => {
      // Observation submission holds a shared lock on this row until it commits.
      const [session] = await tx
        .select()
        .from(inventoryScanSessions)
        .where(eq(inventoryScanSessions.id, sessionId))
        .for("update");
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
          "Only the session creator can close the session",
        );

      if (!session.closedAt) {
        const [closed] = await tx
          .update(inventoryScanSessions)
          .set({
            closedAt: sql`greatest(clock_timestamp(), ${inventoryScanSessions.createdAt})`,
          })
          .where(eq(inventoryScanSessions.id, session.id))
          .returning({ closedAt: inventoryScanSessions.closedAt });
        session.closedAt = closed!.closedAt;
      }
      return { session, areaIds: await sessionAreaIds(tx, session.id) };
    });
  }
}
