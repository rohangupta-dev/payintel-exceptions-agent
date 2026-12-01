# Duplicate payment (AM05, DUPL)

Applies to: AM05, DUPL
Category: DUPLICATE

## When it happens
The receiving side detected that the same payment (same end-to-end id, amount and parties) was already received.

## Handling
1. Confirm that the original payment settled successfully.
2. If it did, cancel the duplicate. Do not resubmit.
3. If the original did not settle, or the payments differ in amount or parties, escalate to operations: this may be two genuine payments.
4. Check the channel or file that produced the duplicate and log a defect if it was a system resend.

Default action (AM05): CANCEL_DUPLICATE
Default action (DUPL): CANCEL_DUPLICATE
