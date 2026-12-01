import type { ModelClient, ModelRequest, ModelResponse } from "./modelClient.js";

/**
 * Deterministic stand-in for the LLM, used in unit tests and offline evals (CI has no AWS credentials).
 * It reads the same prompt the real model gets and follows the runbook's "Default action (CODE): ACTION" line.
 * It proves the plumbing (retrieval, policy, validation, citations), not model quality; run `npm run eval:live` for that.
 */
export class RuleModelClient implements ModelClient {
  readonly modelId = "offline-rule-model";

  async converse(req: ModelRequest): Promise<ModelResponse> {
    const ctx = extractJson(req.user, "CASE_JSON") as { reasonCode: string; allowedActions: string[] };
    const chunks = [...req.user.matchAll(/<runbook id="([^"]+)">([\s\S]*?)<\/runbook>/g)].map((m) => ({
      id: m[1]!,
      text: m[2]!,
    }));
    const re = new RegExp(`Default action \\(${escapeRe(ctx.reasonCode)}\\):\\s*([A-Z_]+)`);
    let action = "ESCALATE_OPS";
    let cite = chunks[0]?.id ?? "none";
    for (const c of chunks) {
      const m = c.text.match(re);
      if (m && ctx.allowedActions.includes(m[1]!)) {
        action = m[1]!;
        cite = c.id;
        break;
      }
    }
    if (!ctx.allowedActions.includes(action)) action = ctx.allowedActions[0] ?? "ESCALATE_OPS";
    const text = JSON.stringify({
      action,
      rationale: `Runbook ${cite} gives ${action} as the default handling for ${ctx.reasonCode}.`,
      citations: [cite],
      confidence: 0.8,
    });
    return { text, inputTokens: Math.ceil(req.user.length / 4), outputTokens: Math.ceil(text.length / 4) };
  }
}

function extractJson(s: string, tag: string): unknown {
  const m = s.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  if (!m) throw new Error(`missing ${tag}`);
  return JSON.parse(m[1]!);
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
