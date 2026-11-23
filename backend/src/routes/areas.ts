import { Hono } from "hono";
import type { StaffEnv } from "../middleware/auth.js";
import type { AreasService } from "../services/areas.service.js";
import { createAreaSchema, updateAreaSchema } from "../validators/areas.js";
import {
  body,
  collection,
  keys,
  pagination,
  queryValue,
} from "../validators/common.js";
import { parse, uuidSchema } from "../validators/scans.js";
import { z } from "zod";

const areaPath = "/api/inventory/areas";
const includeArchivedSchema = z.enum(["true", "false"]).default("false");

export function areaRoutes(service: AreasService) {
  const router = new Hono<StaffEnv>();
  router.get("/", async (c) => {
    const page = pagination(c, ["includeArchived"]);
    const includeArchived =
      parse(includeArchivedSchema, queryValue(c, "includeArchived")) === "true";
    return c.json(collection(await service.list(page, includeArchived), page));
  });
  router.get("/:areaId", async (c) => {
    keys(c.req.query(), []);
    return c.json({
      data: await service.get(parse(uuidSchema, c.req.param("areaId"))),
    });
  });
  router.post("/", async (c) => {
    keys(c.req.query(), []);
    const { name } = parse(createAreaSchema, await body(c));
    const area = await service.create(name);
    c.header("Location", `${areaPath}/${area.id}`);
    return c.json({ data: area }, 201);
  });
  router.patch("/:areaId", async (c) => {
    keys(c.req.query(), []);
    const areaId = parse(uuidSchema, c.req.param("areaId"));
    return c.json({
      data: await service.update(
        areaId,
        parse(updateAreaSchema, await body(c)),
      ),
    });
  });
  return router;
}
