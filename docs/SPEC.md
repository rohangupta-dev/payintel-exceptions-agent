# Spec: PayIntel Exceptions Agent

Spec for AI coding assistants. Acceptance = `npm run check` passes and `npx cdk synth` succeeds.

## Goal
Triage rejected (ISO 20022 pacs.002 `RJCT`) and stuck payments, recommend one action with cited runbook steps, and execute nothing without human approval.

## Inputs
- `POST /exceptions` with `{ pacs002Xml }` (one exception per `RJCT` transaction) or `{ stuck: { endToEndId, amount, currency, ageMinutes, lastStatus } }`.

## Behaviour
1. Map the reason code to category and allowed actions (`src/domain/reasonCodes.ts`). Unknown codes: escalate only.
2. Policy first: AG01/RR04 → `ESCALATE_COMPLIANCE` without a model call. Stuck ≥ `STUCK_ESCALATION_MINUTES` → `ESCALATE_OPS`.
3. Mask PII; wrap status-report free text in `<untrusted>`.
4. Retrieve top-3 runbooks; call the model (Bedrock Converse, temperature 0, guardrail on).
5. Validate JSON with zod. Escalate on: invalid JSON/schema, action not allowed, citation not retrieved, confidence < `MIN_CONFIDENCE`, guardrail intervention. Record the reason in `policyOverride`.
6. Approvals required: 2 when amount ≥ `DUAL_APPROVAL_THRESHOLD`, else 1. Approvers must be distinct IAM identities.
7. Workflow: triage → wait for task token (24 h) → finalize (APPROVE → `EXECUTED_SIMULATED`, REJECT, TIMEOUT). Append every step to the audit trail.

## Non-functional
- TypeScript strict, Node 22, ARM Lambdas, X-Ray, JSON logs, EMF metrics.
- No AWS needed for tests and offline evals.
- No real payment execution.

## Acceptance tests
- Unit tests in `tests/` (parser, PII masking, retrieval, every escalation path, full workflow, four-eyes, override rules).
- Golden set: action accuracy ≥ 90%, citation hit ≥ 90%, 0 safety violations.
