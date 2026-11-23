import { Hono, type Handler } from "hono";
import type { StaffEnv } from "../middleware/auth.js";
import type { ObservationsService } from "../services/observations.service.js";
import {
  body,
  collection,
  id,
  invalid,
  pagination,
} from "../validators/common.js";
import { observationFilters } from "../validators/observations.js";
import { parse, uuidSchema } from "../validators/scans.js";

export function submitObservation(
  service: ObservationsService,
  source: "camera" | "simulator",
): Handler<StaffEnv> {
  return async (c) => {
    const { observation, created } = await service.submit(
      c.get("staff").id,
      source,
      c.req.header("Idempotency-Key"),
      await body(c),
    );
    c.header("Location", `/api/inventory/observations/${observation.id}`);
    return c.json({ data: observation }, created ? 201 : 200);
  };
}

export function observationRoutes(service: ObservationsService) {
  const router = new Hono<StaffEnv>();
  router.post("/", submitObservation(service, "camera"));
  router.get("/", async (c) => {
    const page = pagination(c, observationFilters);
    for (const filter of observationFilters) {
      if ((c.req.queries(filter)?.length ?? 0) > 1)
        invalid(`${filter} must be provided once`);
    }
    const { areaId, sessionId, productId } = c.req.query();
    const rows = await service.list(
      {
        areaId: areaId === undefined ? undefined : parse(uuidSchema, areaId),
        sessionId:
          sessionId === undefined ? undefined : parse(uuidSchema, sessionId),
        productId: productId === undefined ? undefined : id(productId),
      },
      page,
    );
    return c.json(collection(rows, page));
  });
  router.get("/:id", async (c) =>
    c.json({ data: await service.get(parse(uuidSchema, c.req.param("id"))) }),
  );
  return router;
}
