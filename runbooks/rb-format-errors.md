# Message format and debtor identification errors (FF01, RR01)

Applies to: FF01, RR01
Category: FORMAT

## When it happens
FF01: the message failed schema or syntax validation at the receiving side.
RR01: the debtor account or identification is missing, often after a mapping change.

## Handling
1. RR01: check whether the debtor account is present in the original instruction. If yes, the mapping dropped it: repair the field and resubmit.
2. FF01: format errors usually point to a defect in mapping or a recent release. Do not repair message by message. Escalate to operations so engineering can fix the root cause, then reprocess the affected batch.
3. If several payments fail with the same code within an hour, raise an incident.

Default action (RR01): REPAIR_AND_RESUBMIT
Default action (FF01): ESCALATE_OPS
