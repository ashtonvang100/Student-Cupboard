import { Hono } from "hono";
import type { inventoryScanSessions } from "../db/schema.js";
import type { StaffEnv } from "../middleware/auth.js";
import type { ScanSessionsService } from "../services/scan-session-persistence.js";
import {
  body,
  collection,
  invalid,
  keys,
  pagination,
  queryValue,
} from "../validators/common.js";
import {
  createSessionSchema,
  sessionStatusSchema,
} from "../validators/scan-sessions.js";
import { parse, uuidSchema } from "../validators/scans.js";

const sessionPath = "/api/inventory/scan-sessions";

function sessionSummary(
  session: typeof inventoryScanSessions.$inferSelect,
  actorId: string,
) {
  return {
    id: session.id,
    mode: session.mode,
    actorId: session.actorId,
    createdAt: session.createdAt,
    closedAt: session.closedAt,
    isOwner: session.actorId === actorId,
  };
}

export function scanSessionRoutes(service: ScanSessionsService) {
  const router = new Hono<StaffEnv>();
  router.get("/", async (c) => {
    const page = pagination(c, ["status"]);
    const status = parse(
      sessionStatusSchema.optional(),
      queryValue(c, "status"),
    );
    const actorId = c.get("staff").id;
    const rows = await service.list(page, status);
    return c.json(
      collection(
        rows.map((session) => sessionSummary(session, actorId)),
        page,
      ),
    );
  });
  router.post("/", async (c) => {
    keys(c.req.query(), []);
    const actorId = c.get("staff").id;
    const idempotencyKey = parse(uuidSchema, c.req.header("Idempotency-Key"));
    const input = parse(createSessionSchema, await body(c));
    const request = { actorId, idempotencyKey };
    const { session, areaIds, created } = await service.create(
      input.mode === "full"
        ? { ...request, mode: "full" }
        : { ...request, mode: "individual", areaId: input.areaIds[0] },
    );
    c.header("Location", `${sessionPath}/${session.id}`);
    return c.json(
      { data: { ...sessionSummary(session, actorId), areaIds } },
      created ? 201 : 200,
    );
  });
  router.get("/:sessionId", async (c) => {
    keys(c.req.query(), []);
    const { session, areaIds } = await service.get(
      parse(uuidSchema, c.req.param("sessionId")),
    );
    return c.json({
      data: { ...sessionSummary(session, c.get("staff").id), areaIds },
    });
  });
  router.post("/:sessionId/close", async (c) => {
    keys(c.req.query(), []);
    const sessionId = parse(uuidSchema, c.req.param("sessionId"));
    if (await c.req.text())
      invalid("Session close does not accept a request body");
    const actorId = c.get("staff").id;
    const { session, areaIds } = await service.close(sessionId, actorId);
    return c.json({ data: { ...sessionSummary(session, actorId), areaIds } });
  });
  return router;
}
