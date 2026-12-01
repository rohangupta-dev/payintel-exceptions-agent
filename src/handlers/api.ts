import type { APIGatewayProxyEventV2WithIAMAuthorizer, APIGatewayProxyResultV2 } from "aws-lambda";
import { ZodError } from "zod";
import { log } from "../observability/log.js";
import { decide, ingest, publicView } from "../service.js";
import { awsPorts } from "../wiring.js";

const json = (statusCode: number, body: unknown): APIGatewayProxyResultV2 => ({
  statusCode,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

/**
 * HTTP API (IAM-authorised):
 *   POST /exceptions                 { pacs002Xml } | { stuck: {...} }
 *   GET  /exceptions/{id}
 *   POST /exceptions/{id}/decision   { decision, overrideAction?, comment? }
 */
export async function handler(event: APIGatewayProxyEventV2WithIAMAuthorizer): Promise<APIGatewayProxyResultV2> {
  const p = awsPorts(false);
  const route = event.routeKey;
  const id = event.pathParameters?.id;
  try {
    const body = event.body ? JSON.parse(event.isBase64Encoded ? Buffer.from(event.body, "base64").toString("utf8") : event.body) : undefined;
    if (route === "POST /exceptions") return json(202, await ingest(body, p));
    if (route === "GET /exceptions/{id}" && id) {
      const rec = await p.repo.get(id);
      return rec ? json(200, publicView(rec)) : json(404, { message: "not found" });
    }
    if (route === "POST /exceptions/{id}/decision" && id) {
      const approver = event.requestContext.authorizer?.iam?.userArn;
      if (!approver) return json(401, { message: "no caller identity" });
      const r = await decide(id, approver, body, p);
      return json(r.status, r);
    }
    return json(404, { message: "unknown route" });
  } catch (err) {
    if (err instanceof ZodError || err instanceof SyntaxError) return json(400, { message: "invalid request", detail: String(err) });
    log("ERROR", "api error", { route, error: String(err) });
    return json(500, { message: "internal error" });
  }
}
