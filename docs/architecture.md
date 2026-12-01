# Architecture

```mermaid
flowchart LR
  subgraph Sources
    P[pacs.002 reject report]
    S[Stuck-payment alert]
  end
  P & S -->|POST /exceptions<br/>IAM auth| API[API Lambda]
  API -->|put case| DDB[(DynamoDB<br/>cases + audit)]
  API -->|StartExecution per exception| SFN{{Step Functions}}
  SFN --> T[Worker: triage]
  T -->|Retrieve| KB[(Bedrock Knowledge Base<br/>or bundled runbooks)]
  T -->|Converse + Guardrail| BR[Amazon Bedrock]
  T --> DDB
  SFN -->|waitForTaskToken| A[Worker: request approval]
  A -->|notify| SNS[SNS → ops]
  OPS[Operator] -->|POST /exceptions/id/decision| API
  API -->|SendTaskSuccess| SFN
  SFN --> F[Worker: finalize<br/>audit trail]
  F --> DDB
```

## Design decisions

**Step Functions for the human-in-the-loop wait.** A task token lets the workflow pause for up to 24 hours at no compute cost, with timeout handling built in. The alternative, polling from Lambda, costs money and is harder to audit.

**Policy before model.** The reason-code table decides the category and the actions ops may take. Compliance codes and SLA breaches never reach the model. The model only chooses within a safe set, so a bad answer degrades to an escalation, not a wrong payment action.

**Structured output, strictly validated.** The model returns JSON validated by a zod schema; the action must be allowed and every citation must be a retrieved runbook. Any failure becomes `ESCALATE_OPS` with the reason recorded (`policyOverride`), which also makes failure modes measurable.

**Two retrievers, one contract.** A local BM25 retriever over bundled runbooks keeps local runs, tests and CI free of AWS. The Bedrock Knowledge Base retriever is a drop-in for production. Both use the runbook file name as the citation id.

**Ports and adapters.** `service.ts` holds the workflow logic behind interfaces for storage, workflow and notifications. The Lambda handlers are thin adapters, so the whole flow is unit-tested in memory.

**Four-eyes on the API, not in the UI.** The approver is the caller's IAM identity from the API Gateway authorizer. Two approvals from different identities are required at or above the amount threshold. DynamoDB conditional writes stop two decisions racing.

**Observability.** Structured JSON logs, CloudWatch Embedded Metric Format for latency, model cost and policy-override rate, X-Ray tracing on Lambda and Step Functions, and an alarm on worker errors.

## Known limitations

- The amount threshold ignores currency. A production version would convert to a reference currency.
- "Execute" only writes to the audit trail. Real repair, return (pacs.004) or cancellation (camt.056) integration would plug in at `finalize`.
- There is no operator UI; the API and SNS notifications are the interface.
- Runbooks are short and synthetic. Real runbooks would be longer and would benefit from Knowledge Base chunking and reranking.
