import { and, desc, eq, sql } from "drizzle-orm";
import type { Database } from "../db/index.js";
import {
  inventoryAreas,
  inventoryObservations,
  inventoryScanSessions,
  inventorySessionAreas,
  products,
} from "../db/schema.js";
import { ApiError } from "../middleware/error-handler.js";
import type { Pagination } from "../validators/common.js";
import {
  observationSchema,
  type ObservationFilters,
} from "../validators/observations.js";
import { parse, uuidSchema } from "../validators/scans.js";

type Observation = typeof inventoryObservations.$inferSelect;
const MATCH_CONFIDENCE = 0.9;

export class ObservationsService {
  constructor(private db: Database) {}

  list(filters: ObservationFilters, page: Pagination) {
    const { areaId, sessionId, productId } = filters;
    return this.db
      .select()
      .from(inventoryObservations)
      .where(
        and(
          areaId ? eq(inventoryObservations.areaId, areaId) : undefined,
          sessionId
            ? eq(inventoryObservations.sessionId, sessionId)
            : undefined,
          productId
            ? eq(inventoryObservations.productId, productId)
            : undefined,
        ),
      )
      .orderBy(
        desc(inventoryObservations.observedAt),
        desc(inventoryObservations.id),
      )
      .limit(page.limit + 1)
      .offset(page.offset);
  }

  async get(id: string) {
    const [observation] = await this.db
      .select()
      .from(inventoryObservations)
      .where(eq(inventoryObservations.id, id));
    if (!observation)
      throw new ApiError(404, "NOT_FOUND", "Observation not found");
    return observation;
  }

  submit(
    actorId: string,
    source: Observation["source"],
    requestKey: unknown,
    input: unknown,
  ) {
    const idempotencyKey = parse(uuidSchema, requestKey).toLowerCase();
    const request = parse(observationSchema, input);
    const { observedAt, scannerResult } = request;
    const areaId = request.areaId?.toLowerCase() ?? null;
    const sessionId = request.sessionId?.toLowerCase() ?? null;
    const candidateProductId = request.candidateProductId ?? null;
    const identityConfidence = request.identityConfidence ?? null;

    return this.db.transaction(async (tx) => {
      // Serialize this key so a retry can replay even after its session closes.
      const lockKey = JSON.stringify([
        "inventory_observations",
        actorId,
        idempotencyKey,
      ]);
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`,
      );
      const [existing] = await tx
        .select({
          observation: inventoryObservations,
          sameResult: sql<boolean>`${inventoryObservations.scannerResult} = ${JSON.stringify(scannerResult)}::jsonb`,
        })
        .from(inventoryObservations)
        .where(
          and(
            eq(inventoryObservations.actorId, actorId),
            eq(inventoryObservations.idempotencyKey, idempotencyKey),
          ),
        );
      if (existing) {
        const { observation, sameResult } = existing;
        if (
          !sameResult ||
          observation.source !== source ||
          observation.observedAt.getTime() !== observedAt.getTime() ||
          observation.areaId !== areaId ||
          observation.sessionId !== sessionId ||
          observation.candidateProductId !== candidateProductId ||
          observation.identityConfidence !== identityConfidence
        )
          throw new ApiError(
            409,
            "IDEMPOTENCY_CONFLICT",
            "Key was already used for a different observation",
          );
        return { observation, created: false };
      }

      if (areaId) {
        const [area] = await tx
          .select({ archivedAt: inventoryAreas.archivedAt })
          .from(inventoryAreas)
          .where(eq(inventoryAreas.id, areaId))
          .for("share");
        if (!area)
          throw new ApiError(404, "AREA_NOT_FOUND", "Inventory area not found");
        if (!sessionId && area.archivedAt)
          throw new ApiError(
            409,
            "AREA_ARCHIVED",
            "Inventory area is archived",
          );
      }
      if (sessionId && areaId) {
        const [session] = await tx
          .select({
            actorId: inventoryScanSessions.actorId,
            closedAt: inventoryScanSessions.closedAt,
          })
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
            "Only the session creator can submit observations",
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
          )
          .for("key share");
        if (!member)
          throw new ApiError(
            409,
            "AREA_NOT_IN_SESSION",
            "Inventory area is outside the session manifest",
          );
      }

      let matchStatus: Observation["matchStatus"] = "unidentified";
      if (candidateProductId !== null) {
        const [candidate] = await tx
          .select({ id: products.id })
          .from(products)
          .where(eq(products.id, candidateProductId))
          .for("key share");
        if (!candidate) matchStatus = "unmatched";
        else if (
          identityConfidence === null ||
          identityConfidence < MATCH_CONFIDENCE
        )
          matchStatus = "uncertain";
        else matchStatus = "matched";
      }

      const [observation] = await tx
        .insert(inventoryObservations)
        .values({
          actorId,
          idempotencyKey,
          source,
          observedAt,
          areaId,
          sessionId,
          productId: matchStatus === "matched" ? candidateProductId : null,
          candidateProductId,
          identityConfidence,
          matchStatus,
          scannerResult,
        })
        .returning();
      return { observation: observation!, created: true };
    });
  }
}
