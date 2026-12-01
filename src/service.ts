import { randomUUID } from "node:crypto";
import { z } from "zod";
import { triage, type TriagePolicy } from "./agent/triage.js";
import { parsePacs002 } from "./domain/pacs002.js";
import { ACTIONS, type Action, type PaymentException } from "./domain/types.js";
import { maskPii } from "./guardrails/pii.js";
import type { ModelClient } from "./llm/modelClient.js";
import { log, metrics } from "./observability/log.js";
import type { Retriever } from "./retrieval/retriever.js";
import type { Approval, CaseRecord, CaseRepo } from "./store/repo.js";

/** Ports to the outside world, so the workflow logic is testable without AWS. */
export interface Ports {
  repo: CaseRepo;
  startWorkflow(exceptionId: string): Promise<void>;
  completeTask(taskToken: string, output: { decision: "APPROVE" | "REJECT"; finalAction: Action }): Promise<void>;
  notify(subject: string, message: string): Promise<void>;
  model?: ModelClient;
  retriever?: Retriever;
  policy?: TriagePolicy;
  now?: () => Date;
}

const now = (p: Ports) => (p.now ? p.now() : new Date()).toISOString();

export const IngestBody = z.union([
  z.object({ pacs002Xml: z.string().min(20).max(1_000_000) }),
  z.object({
    stuck: z.object({
      endToEndId: z.string().min(1).max(35),
      amount: z.number().nonnegative(),
      currency: z.string().length(3),
      ageMinutes: z.number().int().nonnegative(),
      lastStatus: z.string().max(4).default("PDNG"),
    }),
  }),
]);

/** API: accept a pacs.002 reject report or a stuck-payment alert, store each exception, start one workflow per exception. */
export async function ingest(body: unknown, p: Ports): Promise<{ exceptionIds: string[] }> {
  const parsed = IngestBody.parse(body);
  const at = now(p);
  const exceptions: PaymentException[] =
    "pacs002Xml" in parsed
      ? parsePacs002(parsed.pacs002Xml, new Date(at))
      : [{ exceptionId: randomUUID(), kind: "STUCK", receivedAt: at, ...parsed.stuck }];
  for (const ex of exceptions) {
    await p.repo.put({ exceptionId: ex.exceptionId, status: "RECEIVED", exception: ex, approvals: [], audit: [{ at, event: "RECEIVED" }], updatedAt: at });
    await p.startWorkflow(ex.exceptionId);
    log("INFO", "exception received", { exceptionId: ex.exceptionId, kind: ex.kind, reasonCode: ex.reasonCode });
  }
  return { exceptionIds: exceptions.map((e) => e.exceptionId) };
}

/** Step Functions task: run the triage agent and store the recommendation. */
export async function runTriage(exceptionId: string, p: Ports) {
  if (!p.model || !p.retriever) throw new Error("model and retriever are required for triage");
  const rec = await mustGet(p, exceptionId);
  const t = await triage(rec.exception, { model: p.model, retriever: p.retriever, policy: p.policy });
  const at = now(p);
  const prev = rec.updatedAt;
  rec.triage = t;
  rec.status = "TRIAGED";
  rec.audit.push({ at, event: "TRIAGED", detail: `${t.recommendation.action}${t.policyOverride ? ` (policy: ${t.policyOverride})` : ""}` });
  rec.updatedAt = at;
  await p.repo.update(rec, prev);
  metrics(
    { Category: t.category },
    {
      TriageLatency: { value: t.usage.latencyMs, unit: "Milliseconds" },
      ModelCostMicroUsd: { value: Math.round(t.usage.costUsd * 1e6), unit: "None" },
      PolicyOverride: { value: t.policyOverride ? 1 : 0, unit: "Count" },
    },
  );
  return { exceptionId, action: t.recommendation.action, approvalsRequired: t.approvalsRequired };
}

/** Step Functions waitForTaskToken task: park the case until a human decides. */
export async function requestApproval(exceptionId: string, taskToken: string, p: Ports) {
  const rec = await mustGet(p, exceptionId);
  const at = now(p);
  const prev = rec.updatedAt;
  rec.taskToken = taskToken;
  rec.status = "AWAITING_APPROVAL";
  rec.audit.push({ at, event: "AWAITING_APPROVAL" });
  rec.updatedAt = at;
  await p.repo.update(rec, prev);
  const t = rec.triage!;
  await p.notify(
    `Payment exception ${exceptionId}: ${t.recommendation.action}`,
    [
      `Category: ${t.category}`,
      `Recommended action: ${t.recommendation.action} (needs ${t.approvalsRequired} approval${t.approvalsRequired > 1 ? "s" : ""})`,
      `Rationale: ${maskPii(t.recommendation.rationale)}`,
      `Runbooks: ${t.recommendation.citations.join(", ")}`,
    ].join("\n"),
  );
}

export const DecisionBody = z.object({
  decision: z.enum(["APPROVE", "REJECT"]),
  overrideAction: z.enum(ACTIONS).optional(),
  comment: z.string().max(500).optional(),
});

/**
 * API: a human approves or rejects. The approver identity comes from IAM auth on the API, never from the body.
 * Four-eyes: when two approvals are required, they must come from two different people.
 */
export async function decide(exceptionId: string, approver: string, body: unknown, p: Ports) {
  const d = DecisionBody.parse(body);
  const rec = await mustGet(p, exceptionId);
  if (rec.status !== "AWAITING_APPROVAL" || !rec.taskToken || !rec.triage) {
    return { status: 409 as const, message: `Case is ${rec.status}, not awaiting approval` };
  }
  if (rec.approvals.some((a) => a.approver === approver)) {
    return { status: 409 as const, message: "This approver has already decided on this case" };
  }
  if (d.overrideAction && !rec.triage.allowedActions.includes(d.overrideAction)) {
    return { status: 400 as const, message: `${d.overrideAction} is not allowed for this case` };
  }
  const at = now(p);
  const prev = rec.updatedAt;
  const approval: Approval = { approver, decision: d.decision, overrideAction: d.overrideAction, comment: d.comment, at };
  rec.approvals.push(approval);
  rec.audit.push({ at, event: d.decision, detail: approver });
  rec.updatedAt = at;

  const approvals = rec.approvals.filter((a) => a.decision === "APPROVE");
  const finalAction = d.overrideAction ?? rec.approvals.find((a) => a.overrideAction)?.overrideAction ?? rec.triage.recommendation.action;
  const done = d.decision === "REJECT" || approvals.length >= rec.triage.approvalsRequired;
  if (done) {
    rec.status = d.decision === "REJECT" ? "REJECTED" : "APPROVED";
    rec.finalAction = finalAction;
    const token = rec.taskToken;
    rec.taskToken = undefined;
    await p.repo.update(rec, prev);
    await p.completeTask(token, { decision: d.decision, finalAction });
    return { status: 200 as const, message: `Case ${rec.status.toLowerCase()}`, finalAction };
  }
  await p.repo.update(rec, prev);
  return { status: 202 as const, message: `Recorded. ${rec.triage.approvalsRequired - approvals.length} more approval(s) needed from a different person` };
}

/**
 * Step Functions task after the decision. This sample does not move money: it records the approved action
 * in the audit trail. Wire the real repair/return/cancel integration here behind the same approval gate.
 */
export async function finalize(exceptionId: string, decision: "APPROVE" | "REJECT" | "TIMEOUT", p: Ports) {
  const rec = await mustGet(p, exceptionId);
  const at = now(p);
  const prev = rec.updatedAt;
  rec.status = decision === "APPROVE" ? "EXECUTED_SIMULATED" : decision === "REJECT" ? "REJECTED" : "TIMED_OUT";
  rec.taskToken = undefined;
  rec.audit.push({ at, event: rec.status, detail: rec.finalAction });
  rec.updatedAt = at;
  await p.repo.update(rec, prev);
  return { exceptionId, status: rec.status };
}

export function publicView(rec: CaseRecord) {
  const { taskToken: _t, exception, ...rest } = rec;
  return { ...rest, exception: { ...exception, additionalInfo: maskPii(exception.additionalInfo) } };
}

async function mustGet(p: Ports, id: string): Promise<CaseRecord> {
  const rec = await p.repo.get(id);
  if (!rec) throw new Error(`Case ${id} not found`);
  return rec;
}
