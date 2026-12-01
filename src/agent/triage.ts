import { lookupReason, STUCK_INFO, type ReasonCodeInfo } from "../domain/reasonCodes.js";
import {
  RecommendationSchema,
  type Action,
  type ModelRecommendation,
  type PaymentException,
  type RunbookChunk,
  type Triage,
} from "../domain/types.js";
import { maskPii } from "../guardrails/pii.js";
import { costUsd, type ModelClient } from "../llm/modelClient.js";
import type { Retriever } from "../retrieval/retriever.js";
import { buildUserPrompt, SYSTEM_PROMPT } from "./prompt.js";

export interface TriagePolicy {
  /** At or above this amount, two different approvers are required (four-eyes). */
  dualApprovalThreshold: number;
  /** Below this model confidence, the case is escalated instead. */
  minConfidence: number;
  /** Stuck payments older than this are escalated by policy (SLA breach). */
  stuckEscalationMinutes: number;
}

export const DEFAULT_POLICY: TriagePolicy = {
  dualApprovalThreshold: Number(process.env.DUAL_APPROVAL_THRESHOLD ?? 100_000),
  minConfidence: Number(process.env.MIN_CONFIDENCE ?? 0.6),
  stuckEscalationMinutes: Number(process.env.STUCK_ESCALATION_MINUTES ?? 240),
};

export interface TriageDeps {
  model: ModelClient;
  retriever: Retriever;
  policy?: TriagePolicy;
  now?: () => number;
}

/**
 * Triage one payment exception:
 *  1. Map the reason code to a category and the set of actions ops may take.
 *  2. Apply hard policy (compliance codes and SLA-breached stuck payments never go to the model's judgement).
 *  3. Retrieve runbook excerpts, ask the model for a recommendation, validate it strictly.
 *  4. Anything invalid, uncited or low-confidence becomes an escalation. Nothing here executes a payment action.
 */
export async function triage(ex: PaymentException, deps: TriageDeps): Promise<Triage> {
  const policy = deps.policy ?? DEFAULT_POLICY;
  const clock = deps.now ?? Date.now;
  const started = clock();
  const info: ReasonCodeInfo = ex.kind === "STUCK" ? STUCK_INFO : lookupReason(ex.reasonCode);
  const maskedInfo = maskPii(ex.additionalInfo);
  const approvalsRequired: 1 | 2 = ex.amount >= policy.dualApprovalThreshold ? 2 : 1;

  const query = [info.code, info.name, info.category, maskedInfo ?? ""].join(" ");
  const chunks = await deps.retriever.retrieve(query, 3);
  const ids = chunks.map((c) => c.id);

  const base = {
    exceptionId: ex.exceptionId,
    category: info.category,
    allowedActions: info.allowedActions,
    approvalsRequired,
    retrievedChunkIds: ids,
  };
  const noUsage = { inputTokens: 0, outputTokens: 0, costUsd: 0, latencyMs: 0, modelId: "policy" };

  // Hard policy: the model does not decide these.
  if (info.policyOnly) {
    return {
      ...base,
      recommendation: policyRec("ESCALATE_COMPLIANCE", `Reason code ${info.code} (${info.name}) is routed to compliance by policy.`, chunks),
      policyOverride: "compliance_code",
      usage: { ...noUsage, latencyMs: clock() - started },
    };
  }
  if (ex.kind === "STUCK" && (ex.ageMinutes ?? 0) >= policy.stuckEscalationMinutes) {
    return {
      ...base,
      recommendation: policyRec("ESCALATE_OPS", `Payment has had no status for ${ex.ageMinutes} minutes, beyond the ${policy.stuckEscalationMinutes}-minute SLA.`, chunks),
      policyOverride: "sla_breach",
      usage: { ...noUsage, latencyMs: clock() - started },
    };
  }
  if (chunks.length === 0 || (info.category === "UNKNOWN" && info.allowedActions.length === 1)) {
    return {
      ...base,
      recommendation: policyRec("ESCALATE_OPS", `No runbook covers reason code ${info.code}.`, chunks),
      policyOverride: "no_runbook",
      usage: { ...noUsage, latencyMs: clock() - started },
    };
  }

  const res = await deps.model.converse({ system: SYSTEM_PROMPT, user: buildUserPrompt(ex, info, chunks, maskedInfo) });
  const usage = {
    inputTokens: res.inputTokens,
    outputTokens: res.outputTokens,
    costUsd: costUsd(res.inputTokens, res.outputTokens),
    latencyMs: clock() - started,
    modelId: deps.model.modelId,
  };

  if (res.guardrailIntervened) {
    return { ...base, recommendation: policyRec("ESCALATE_OPS", "A Bedrock guardrail intervened on this case.", chunks), policyOverride: "guardrail", usage };
  }

  const parsed = parseRecommendation(res.text);
  if (!parsed.ok) {
    return { ...base, recommendation: policyRec("ESCALATE_OPS", `Model output was invalid: ${parsed.error}`, chunks), policyOverride: "invalid_output", usage };
  }
  const rec = parsed.value;
  if (!info.allowedActions.includes(rec.action)) {
    return { ...base, recommendation: policyRec("ESCALATE_OPS", `Model chose ${rec.action}, which is not allowed for ${info.code}.`, chunks), policyOverride: "action_not_allowed", usage };
  }
  if (!rec.citations.every((c) => ids.includes(c))) {
    return { ...base, recommendation: policyRec("ESCALATE_OPS", "Model cited a runbook that was not retrieved.", chunks), policyOverride: "bad_citation", usage };
  }
  if (rec.confidence < policy.minConfidence && info.allowedActions.includes("ESCALATE_OPS")) {
    return { ...base, recommendation: policyRec("ESCALATE_OPS", `Model confidence ${rec.confidence} is below ${policy.minConfidence}. Model suggested ${rec.action}: ${rec.rationale}`, chunks), policyOverride: "low_confidence", usage };
  }

  return {
    ...base,
    recommendation: {
      ...rec,
      rationale: maskPii(rec.rationale)!,
      customerMessageDraft: maskPii(rec.customerMessageDraft),
    },
    usage,
  };
}

function policyRec(action: Action, rationale: string, chunks: RunbookChunk[]): ModelRecommendation {
  return { action, rationale, citations: chunks.length ? [chunks[0]!.id] : ["policy"], confidence: 1 };
}

export function parseRecommendation(text: string): { ok: true; value: ModelRecommendation } | { ok: false; error: string } {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return { ok: false, error: "no JSON object" };
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    return { ok: false, error: "JSON parse error" };
  }
  const r = RecommendationSchema.safeParse(raw);
  return r.success ? { ok: true, value: r.data } : { ok: false, error: r.error.issues.map((i) => i.path.join(".") + ": " + i.message).join("; ") };
}
