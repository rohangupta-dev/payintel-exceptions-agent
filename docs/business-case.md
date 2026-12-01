# Business case: AI-assisted payment exception triage

All numbers below are **assumptions** to show the method. Replace them with a bank's own volumes, handling times and costs.

## Value

| Driver | Assumption | Formula |
|---|---|---|
| Exceptions per day | 400 | A |
| Manual triage time per exception | 12 min | B |
| Triage time with the agent (operator reviews and approves) | 4 min | C |
| Loaded cost of an operations FTE per hour | NOK 900 | D |
| Working days per year | 250 | E |

Hours saved per year = A × (B − C) / 60 × E = 400 × 8 / 60 × 250 ≈ **13,300 hours**
Value per year = hours × D ≈ **NOK 12.0 million**

Secondary benefits, harder to price:
- More consistent handling across shifts and less reliance on a few experts.
- Faster customer communication on rejected payments.
- A complete audit trail of who approved what and why, useful for internal audit and regulators.
- Data on which reason codes and counterparties cause the most exceptions, feeding root-cause fixes upstream.

## Cost

| Item | Assumption |
|---|---|
| Model cost per triaged exception | measured by `npm run eval:live` (avg cost per call) |
| Lambda, Step Functions, DynamoDB, API Gateway | pay-per-request; small at these volumes |
| Knowledge Base vector store | the main fixed cost if used; size it to the runbook corpus |
| Build: proof of concept | 2–3 weeks, 1–2 engineers |
| Build: production hardening and integration | 2–3 months, small team |
| Run: model monitoring, runbook upkeep, eval refresh | part of an existing ops/engineering team |

## Risks and mitigations

See the responsible-AI table in the [README](../README.md). The key design choice is that the model recommends and a human decides, so the worst case of a bad answer is an unnecessary escalation.

## Rollout: from proof of concept to scaled adoption

1. **Shadow mode (4–6 weeks).** The agent triages live exceptions but operators do not see the recommendation. Compare against operator decisions; refine runbooks and prompts until agreement passes an agreed bar.
2. **Assist mode.** Operators see recommendations for low-risk categories (technical, duplicates, beneficiary data). Track acceptance rate, overrides and handling time.
3. **Expand.** Add categories as live eval results and override rates allow. Compliance stays policy-routed.
4. **Integrate.** Connect approved actions to the repair, return and cancellation flows, still behind the approval gate.

## Success measures

- Median triage time per exception
- Operator acceptance rate of recommendations, and override reasons
- Escalation rate and policy-override rate
- Live eval accuracy and safety violations on the golden set, re-run on every change
- Cost per triaged exception
