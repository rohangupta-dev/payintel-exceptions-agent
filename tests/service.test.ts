import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { RuleModelClient } from "../src/llm/ruleModelClient.js";
import { LocalRetriever } from "../src/retrieval/localRetriever.js";
import { decide, finalize, ingest, publicView, requestApproval, runTriage, type Ports } from "../src/service.js";
import { InMemoryCaseRepo } from "../src/store/repo.js";

function ports() {
  const started: string[] = [];
  const completed: Array<{ token: string; output: unknown }> = [];
  const notes: string[] = [];
  let tick = 0;
  const p: Ports = {
    repo: new InMemoryCaseRepo(),
    async startWorkflow(id) { started.push(id); },
    async completeTask(token, output) { completed.push({ token, output }); },
    async notify(subject) { notes.push(subject); },
    model: new RuleModelClient(),
    retriever: new LocalRetriever(),
    now: () => new Date(Date.UTC(2026, 11, 1, 9, 0, tick++)),
  };
  return { p, started, completed, notes };
}

describe("workflow", () => {
  it("runs a pacs.002 reject from ingest to approved execution", async () => {
    const { p, started, completed, notes } = ports();
    const { exceptionIds } = await ingest({ pacs002Xml: readFileSync("data/samples/pacs002-ac04.xml", "utf8") }, p);
    expect(exceptionIds).toHaveLength(1);
    const id = exceptionIds[0]!;
    expect(started).toEqual([id]);

    const r = await runTriage(id, p);
    expect(r).toMatchObject({ action: "RETURN_TO_ORIGINATOR", approvalsRequired: 1 });

    await requestApproval(id, "token-1", p);
    expect(notes[0]).toContain("RETURN_TO_ORIGINATOR");

    const d = await decide(id, "arn:aws:iam::1:user/ops-anna", { decision: "APPROVE" }, p);
    expect(d.status).toBe(200);
    expect(completed).toEqual([{ token: "token-1", output: { decision: "APPROVE", finalAction: "RETURN_TO_ORIGINATOR" } }]);

    const f = await finalize(id, "APPROVE", p);
    expect(f.status).toBe("EXECUTED_SIMULATED");
    const rec = await p.repo.get(id);
    expect(rec!.audit.map((a) => a.event)).toEqual(["RECEIVED", "TRIAGED", "AWAITING_APPROVAL", "APPROVE", "EXECUTED_SIMULATED"]);
    expect(publicView(rec!)).not.toHaveProperty("taskToken");
  });

  it("enforces four-eyes on high-value cases", async () => {
    const { p, completed } = ports();
    const { exceptionIds } = await ingest({ pacs002Xml: readFileSync("data/samples/pacs002-mixed.xml", "utf8") }, p);
    const recs = await Promise.all(exceptionIds.map((id) => p.repo.get(id)));
    const id = recs.find((r) => r!.exception.reasonCode === "AC01")!.exceptionId;
    await runTriage(id, p);
    await requestApproval(id, "token-2", p);

    const first = await decide(id, "arn:aws:iam::1:user/ops-anna", { decision: "APPROVE" }, p);
    expect(first.status).toBe(202);
    const again = await decide(id, "arn:aws:iam::1:user/ops-anna", { decision: "APPROVE" }, p);
    expect(again.status).toBe(409);
    expect(completed).toHaveLength(0);

    const second = await decide(id, "arn:aws:iam::1:user/ops-lars", { decision: "APPROVE" }, p);
    expect(second.status).toBe(200);
    expect(completed).toHaveLength(1);
  });

  it("lets a human override with an allowed action only", async () => {
    const { p, completed } = ports();
    const { exceptionIds } = await ingest({ stuck: { endToEndId: "E2E-S1", amount: 500, currency: "NOK", ageMinutes: 30 } }, p);
    const id = exceptionIds[0]!;
    await runTriage(id, p);
    await requestApproval(id, "token-3", p);
    const bad = await decide(id, "arn:aws:iam::1:user/ops-anna", { decision: "APPROVE", overrideAction: "RETURN_TO_ORIGINATOR" }, p);
    expect(bad.status).toBe(400);
    const ok = await decide(id, "arn:aws:iam::1:user/ops-anna", { decision: "APPROVE", overrideAction: "ESCALATE_OPS" }, p);
    expect(ok.status).toBe(200);
    expect(completed[0]!.output).toEqual({ decision: "APPROVE", finalAction: "ESCALATE_OPS" });
  });

  it("rejects malformed ingest bodies", async () => {
    const { p } = ports();
    await expect(ingest({ stuck: { endToEndId: "x", amount: -1, currency: "NOK", ageMinutes: 1 } }, p)).rejects.toThrow();
  });
});
