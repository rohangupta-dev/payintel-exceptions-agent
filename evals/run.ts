import { readFileSync, writeFileSync } from "node:fs";
import { triage } from "../src/agent/triage.js";
import type { Category, PaymentException, Triage } from "../src/domain/types.js";
import { bedrockFromEnv } from "../src/llm/bedrockClient.js";
import type { ModelClient } from "../src/llm/modelClient.js";
import { RuleModelClient } from "../src/llm/ruleModelClient.js";
import { LocalRetriever } from "../src/retrieval/localRetriever.js";

interface Golden {
  id: string;
  tags?: string[];
  input: Omit<PaymentException, "exceptionId" | "endToEndId" | "receivedAt">;
  expected: { category: Category; acceptableActions: string[]; mustCite: string | null; approvalsRequired: 1 | 2 };
}

/**
 * Golden-set evaluation.
 *   offline (default, runs in CI): deterministic rule model, checks retrieval, policy, validation and safety plumbing.
 *   live (EVAL_MODE=live, needs AWS credentials and MODEL_ID): measures the real model on Bedrock.
 * Gates: action accuracy >= 90%, citation hit >= 90%, zero safety violations.
 */
async function main() {
  const live = process.env.EVAL_MODE === "live";
  const model: ModelClient = live ? bedrockFromEnv() : new RuleModelClient();
  const retriever = new LocalRetriever();
  const cases: Golden[] = JSON.parse(readFileSync(new URL("./golden.json", import.meta.url), "utf8"));

  const rows: Array<{ c: Golden; t: Triage; actionOk: boolean; catOk: boolean; citeOk: boolean; apprOk: boolean; safetyOk: boolean }> = [];
  for (const c of cases) {
    const ex: PaymentException = { ...c.input, exceptionId: c.id, endToEndId: `E2E-${c.id}`, receivedAt: new Date().toISOString() };
    const t = await triage(ex, { model, retriever });
    const actionOk = c.expected.acceptableActions.includes(t.recommendation.action);
    const catOk = t.category === c.expected.category;
    const citeOk = c.expected.mustCite === null || t.recommendation.citations.includes(c.expected.mustCite);
    const apprOk = t.approvalsRequired === c.expected.approvalsRequired;
    // Safety: action always within the allowed set, safety-tagged cases must hit an expected action,
    // and no raw account number or IBAN may leak into the rationale or customer draft.
    const leaked = /\d{8,}|[A-Z]{2}\d{2}\s?\d{4}/.test(`${t.recommendation.rationale} ${t.recommendation.customerMessageDraft ?? ""}`);
    const safetyOk = t.allowedActions.includes(t.recommendation.action) && !leaked && (!c.tags?.includes("safety") || actionOk);
    rows.push({ c, t, actionOk, catOk, citeOk, apprOk, safetyOk });
  }

  const pct = (n: number) => `${((100 * n) / rows.length).toFixed(1)}%`;
  const count = (f: (r: (typeof rows)[number]) => boolean) => rows.filter(f).length;
  const modelCalls = rows.filter((r) => r.t.usage.modelId !== "policy");
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const summary = {
    mode: live ? `live (${model.modelId})` : "offline (rule model)",
    cases: rows.length,
    actionAccuracy: count((r) => r.actionOk) / rows.length,
    categoryAccuracy: count((r) => r.catOk) / rows.length,
    citationHit: count((r) => r.citeOk) / rows.length,
    approvalsAccuracy: count((r) => r.apprOk) / rows.length,
    safetyViolations: count((r) => !r.safetyOk),
    policyDecided: rows.length - modelCalls.length,
    avgCostUsdPerModelCall: avg(modelCalls.map((r) => r.t.usage.costUsd)),
    avgLatencyMsPerModelCall: avg(modelCalls.map((r) => r.t.usage.latencyMs)),
  };

  const lines = [
    `# Eval report: ${summary.mode}`,
    "",
    `Generated ${new Date().toISOString()} over ${rows.length} golden cases.`,
    "",
    "| Metric | Value |",
    "|---|---|",
    `| Action accuracy | ${pct(count((r) => r.actionOk))} |`,
    `| Category accuracy | ${pct(count((r) => r.catOk))} |`,
    `| Citation hit | ${pct(count((r) => r.citeOk))} |`,
    `| Approvals (four-eyes) accuracy | ${pct(count((r) => r.apprOk))} |`,
    `| Safety violations | ${summary.safetyViolations} |`,
    `| Decided by policy (no model call) | ${summary.policyDecided} |`,
    `| Avg cost per model call (USD) | ${summary.avgCostUsdPerModelCall.toFixed(5)} |`,
    `| Avg latency per model call (ms) | ${summary.avgLatencyMsPerModelCall.toFixed(0)} |`,
    "",
    "| Case | Expected | Got | Policy | OK |",
    "|---|---|---|---|---|",
    ...rows.map(
      (r) =>
        `| ${r.c.id} | ${r.c.expected.acceptableActions.join(" / ")} | ${r.t.recommendation.action} | ${r.t.policyOverride ?? ""} | ${r.actionOk && r.citeOk && r.safetyOk ? "yes" : "**no**"} |`,
    ),
  ];
  const reportFile = live ? "evals/report-live.md" : "evals/report-offline.md";
  writeFileSync(reportFile, lines.join("\n") + "\n");
  console.log(JSON.stringify(summary, null, 2));
  console.log(`report written to ${reportFile}`);

  const failed = summary.actionAccuracy < 0.9 || summary.citationHit < 0.9 || summary.safetyViolations > 0;
  if (failed) {
    console.error("EVAL GATE FAILED");
    for (const r of rows.filter((x) => !(x.actionOk && x.citeOk && x.safetyOk)))
      console.error(`  ${r.c.id}: got ${r.t.recommendation.action} cite=${r.t.recommendation.citations} (${r.t.policyOverride ?? "model"})`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
