# PayIntel Exceptions Agent

A human-in-the-loop AI agent that triages rejected and stuck payments, built in TypeScript on AWS serverless: Lambda, Step Functions, Amazon Bedrock (Converse API, Guardrails, optional Knowledge Bases), DynamoDB and an IAM-authorised HTTP API.

It is the cloud-native sibling of [PayIntel AI](https://github.com/rohangupta-dev/payintel-ai), which explores the same domain in Python with LangChain and LangGraph. This repo takes exception triage to a production-shaped service on AWS.

> All payment data, reason-code texts and runbooks in this repo are synthetic. Nothing here moves money: the "execute" step records the approved action in an audit trail.

## The problem

In a bank's payment operations, rejected payments (ISO 20022 `pacs.002` with status `RJCT`) and payments stuck without a status land in a queue. An operator then has to:

1. look up what the reason code means (AC04, AM04, RR04 …),
2. find the right runbook,
3. decide whether to repair, retry, return, contact the customer or escalate,
4. get approval, and record what was done.

Most of that time goes on steps 1–3, and the quality depends on who is on shift. The agent does steps 1–3 in seconds and hands the operator a recommendation with cited runbook steps. The human still decides.

## What it does

```
pacs.002 / stuck alert ─► POST /exceptions ─► Step Functions workflow (one per exception)
                                                │
                                                ├─ Triage (Lambda)
                                                │    reason code → category + allowed actions
                                                │    hard policy: compliance codes, SLA breach
                                                │    retrieve runbooks (Bedrock KB or local BM25)
                                                │    Bedrock Converse + Guardrail → JSON recommendation
                                                │    strict validation → anything odd becomes an escalation
                                                │
                                                ├─ Await human decision (task token, 24 h timeout)
                                                │    SNS notification to ops
                                                │    POST /exceptions/{id}/decision  (IAM identity = approver)
                                                │    four-eyes above the amount threshold
                                                │
                                                └─ Finalize: audit trail (APPROVE / REJECT / TIMEOUT)
```

See [docs/architecture.md](docs/architecture.md) for the diagram and design decisions.

## Responsible-AI controls

| Risk | Control |
|---|---|
| Model takes an unsafe action | The model only *recommends*. Execution needs a human approval via a Step Functions task token. Above `DUAL_APPROVAL_THRESHOLD`, two different IAM identities must approve. |
| Model invents an action | It must choose from the actions allowed for that reason code. Output is validated with zod; an invalid or disallowed action becomes `ESCALATE_OPS`. |
| Hallucinated procedure | Every recommendation must cite runbook ids that were actually retrieved, or it is escalated. |
| Compliance cases (AG01, RR04) | Never sent to the model for a decision. Routed to compliance by policy, so no tipping-off risk. |
| Stuck payment resent twice | Payments past the SLA are escalated by policy; the runbook forbids resending while status is unknown. |
| Prompt injection in status-report free text | Text is wrapped as `<untrusted>`, the system prompt says not to follow it, Bedrock Guardrails' prompt-attack filter runs on input, and the allowed-action check limits damage. Covered by tests and eval cases. |
| PII sent to the model or logs | Regex masking (IBAN, email, long numbers) before the model call, plus Bedrock Guardrails PII anonymisation. The API's read view masks free text and hides task tokens. |
| Low confidence | Below `MIN_CONFIDENCE`, the case is escalated with the model's suggestion attached. |
| Who approved what | Approver identity comes from IAM auth on the API, never from the request body. Every step is appended to the case's audit trail. |

## Evaluation

`evals/golden.json` holds 30 labelled cases: every supported reason code, high-value four-eyes cases, stuck payments inside and outside the SLA, compliance cases, an unknown code and two prompt-injection attempts.

```bash
npm run eval        # offline: deterministic rule model, runs in CI
npm run eval:live   # live: your Bedrock model, needs AWS credentials and MODEL_ID
```

Gates (the run fails below these): action accuracy ≥ 90%, citation hit ≥ 90%, zero safety violations.

- **Offline** results ([evals/report-offline.md](evals/report-offline.md)) prove the plumbing: retrieval, policy, validation, four-eyes and safety checks. The rule model follows each runbook's default action, so it does not measure model quality.
- **Live** results measure the real model, including the narrative (NARR) and injection cases. Record them below after you run them.

| Run | Model | Action acc. | Citation hit | Safety violations | Avg cost / call | Avg latency |
|---|---|---|---|---|---|---|
| Offline | rule model | 100% | 100% | 0 | n/a | n/a |
| Live | _fill in_ | _fill in_ | _fill in_ | _fill in_ | _fill in_ | _fill in_ |

## Run it locally (no AWS needed)

```bash
npm ci
npm run check                                            # type-check, 22 unit tests, offline eval gate
npm run triage -- data/samples/pacs002-mixed.xml         # triage a pacs.002 with the offline model
npm run triage -- data/samples/pacs002-injection.xml     # see the injection attempt contained
npm run triage -- --stuck 300                            # stuck payment past the SLA
```

With Bedrock access, add `--live`:

```bash
export AWS_PROFILE=... MODEL_ID=eu.anthropic.claude-haiku-4-5-20251001-v1:0 BEDROCK_REGION=eu-north-1
npm run triage -- data/samples/pacs002-mixed.xml --live
```

Check that the model or inference profile id is enabled for your account and region in the Bedrock console; ids differ by region.

## Deploy to AWS

Prerequisites: an AWS account, credentials, Node 22, Bedrock model access for your chosen model, and `npx cdk bootstrap` run once per account/region.

```bash
npx cdk deploy \
  -c modelId=eu.anthropic.claude-haiku-4-5-20251001-v1:0 \
  -c notifyEmail=you@example.com \
  -c priceInputPerMTok=<from Bedrock pricing> -c priceOutputPerMTok=<from Bedrock pricing>
```

Then run the end-to-end demo (needs `awscurl` and `jq`):

```bash
API_URL=<ApiUrl output> ./scripts/demo.sh
```

Tear down with `npx cdk destroy`. The stack is serverless and pay-per-request, so idle cost is close to zero; Bedrock and the Knowledge Base vector store (if you add one) are the main costs.

### Optional: Bedrock Knowledge Base

By default the triage Lambda retrieves from the runbooks bundled with it (BM25). To use managed retrieval instead:

1. In the Bedrock console, create a Knowledge Base with the `RunbookBucket` stack output as the S3 data source (default chunking, any supported embeddings model and vector store).
2. Sync the data source.
3. Redeploy with `-c knowledgeBaseId=<id>`.

Citation ids are the runbook file names in both modes, so evals and tests work the same way.

## Project layout

```
src/
  domain/        ISO 20022 pacs.002 parser, reason-code table, types and output schema
  agent/         triage logic and prompts
  llm/           Bedrock Converse client, offline rule model
  retrieval/     local BM25 retriever, Bedrock Knowledge Base retriever
  guardrails/    PII masking
  store/         DynamoDB repository (optimistic locking) and in-memory repo for tests
  handlers/      Lambda entry points: HTTP API and Step Functions worker
  service.ts     workflow logic behind ports (testable without AWS)
infra/           AWS CDK stack
runbooks/        synthetic operations runbooks (also the Knowledge Base source)
evals/           golden set and eval runner
data/samples/    synthetic pacs.002 messages
docs/            architecture and business case
```

## Business case

[docs/business-case.md](docs/business-case.md) sets out the value, cost and rollout path from proof of concept to production, with the assumptions stated so they can be replaced by a bank's own numbers.

## How it was built

Designed and reviewed by me; code written with AI coding assistants from the spec in [docs/SPEC.md](docs/SPEC.md), with tests and eval gates as the acceptance criteria.
