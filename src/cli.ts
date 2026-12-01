import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { triage } from "./agent/triage.js";
import { parsePacs002 } from "./domain/pacs002.js";
import type { PaymentException } from "./domain/types.js";
import { bedrockFromEnv } from "./llm/bedrockClient.js";
import { RuleModelClient } from "./llm/ruleModelClient.js";
import { LocalRetriever } from "./retrieval/localRetriever.js";

/**
 * Local triage without deploying anything.
 *   npm run triage -- data/samples/pacs002-ac04.xml          (offline rule model)
 *   MODEL_ID=... npm run triage -- data/samples/pacs002-ac04.xml --live   (Amazon Bedrock)
 *   npm run triage -- --stuck 300                            (stuck payment, 300 minutes)
 */
async function main() {
  const args = process.argv.slice(2);
  const live = args.includes("--live");
  const model = live ? bedrockFromEnv() : new RuleModelClient();
  const retriever = new LocalRetriever();

  let exceptions: PaymentException[];
  const stuckIdx = args.indexOf("--stuck");
  if (stuckIdx >= 0) {
    exceptions = [
      {
        exceptionId: randomUUID(),
        kind: "STUCK",
        endToEndId: "E2E-LOCAL-STUCK",
        amount: 2500,
        currency: "NOK",
        ageMinutes: Number(args[stuckIdx + 1] ?? 60),
        lastStatus: "PDNG",
        receivedAt: new Date().toISOString(),
      },
    ];
  } else {
    const file = args.find((a) => !a.startsWith("--"));
    if (!file) throw new Error("usage: npm run triage -- <pacs002.xml> [--live] | --stuck <minutes>");
    exceptions = parsePacs002(readFileSync(file, "utf8"));
  }
  for (const ex of exceptions) {
    const t = await triage(ex, { model, retriever });
    console.log(JSON.stringify({ endToEndId: ex.endToEndId, reasonCode: ex.reasonCode ?? ex.kind, ...t }, null, 2));
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
