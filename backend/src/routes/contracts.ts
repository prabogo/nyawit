import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { requireAuth, requireHumanSession } from "../middleware/auth";
import { actor, parseBody, readJson, readOptionalJson } from "../lib/route-helpers";
import {
  approveContractSchema,
  contractListQuerySchema,
  createContractSchema,
  rejectContractSchema,
  validateContractSchema,
} from "../lib/contract-validation";
import {
  ContractError,
  type ContractService,
} from "../lib/contract-service";
import type { AppBindings, VerifyToken } from "../types";

function toHttp(error: unknown): HTTPException {
  if (error instanceof ContractError) {
    return new HTTPException(error.status as 400, { message: error.message });
  }
  if (error instanceof HTTPException) {
    return error;
  }
  throw error;
}

export function contractRoutes(
  verifyToken: VerifyToken,
  contracts: ContractService,
  portalGroups: readonly string[],
): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();
  const guard = requireAuth(verifyToken, portalGroups);

  const human = requireHumanSession(
    "Contract approval requires a human session, not an API token",
  );

  routes.get("/contracts", guard, async (c) => {
    const query = parseBody(contractListQuerySchema, {
      kind: c.req.query("kind") ?? undefined,
      status: c.req.query("status") ?? undefined,
      subject: c.req.query("subject") ?? undefined,
      limit: c.req.query("limit") ?? undefined,
    });
    return c.json({
      contracts: await contracts.list({
        kind: query.kind ?? null,
        status: query.status ?? null,
        subject: query.subject ?? null,
        limit: query.limit ?? null,
      }),
    });
  });

  routes.post("/contracts", guard, async (c) => {
    const payload = parseBody(createContractSchema, await readJson(c));
    try {
      const created = await contracts.create(payload, actor(c));
      return c.json(created.length === 1 ? created[0] : { contracts: created }, 201);
    } catch (error) {
      throw toHttp(error);
    }
  });

  routes.get("/contracts/:contractId", guard, async (c) => {
    const contract = await contracts.get(c.req.param("contractId"));
    if (!contract) {
      throw new HTTPException(404, { message: "Contract does not exist" });
    }
    return c.json({
      contract,
      shots: await contracts.listShots(contract.id),
      history: await contracts.history(contract.subject, contract.kind),
    });
  });

  routes.get("/contracts/:contractId/diff", guard, async (c) => {
    try {
      const diff = await contracts.diff(
        c.req.param("contractId"),
        c.req.query("against") ?? null,
      );
      return c.json(diff);
    } catch (error) {
      throw toHttp(error);
    }
  });

  routes.post("/contracts/:contractId/request-review", guard, async (c) => {
    try {
      const contract = await contracts.requestReview(c.req.param("contractId"), actor(c));
      return c.json(contract);
    } catch (error) {
      throw toHttp(error);
    }
  });

  routes.post("/contracts/:contractId/approve", guard, human, async (c) => {
    const payload = parseBody(approveContractSchema, await readOptionalJson(c));
    try {
      const contract = await contracts.approve(
        c.req.param("contractId"),
        c.get("user"),
        payload,
      );
      return c.json(contract);
    } catch (error) {
      throw toHttp(error);
    }
  });

  routes.post("/contracts/:contractId/reject", guard, human, async (c) => {
    const payload = parseBody(rejectContractSchema, await readJson(c));
    try {
      const contract = await contracts.reject(
        c.req.param("contractId"),
        c.get("user"),
        payload.comment,
      );
      return c.json(contract);
    } catch (error) {
      throw toHttp(error);
    }
  });

  routes.post("/contracts/:contractId/validate", guard, async (c) => {
    const payload = parseBody(validateContractSchema, await readOptionalJson(c));
    try {
      return c.json(
        await contracts.validateRetroactive(
          c.req.param("contractId"),
          payload.limit ?? 20,
          payload.runIds,
        ),
      );
    } catch (error) {
      throw toHttp(error);
    }
  });

  return routes;
}
