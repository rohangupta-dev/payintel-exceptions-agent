# Stuck payments: no status within SLA (STUCK)

Applies to: STUCK
Category: TECHNICAL

## When it happens
A payment has been sent but no final status (accepted or rejected) has come back. It sits in pending (PDNG) or accepted-in-process (ACSP).

## Handling
1. Never resend the payment while its status is unknown: that risks paying twice.
2. Within the SLA, send a status request (pacs.028) and wait for the response. Most stuck payments resolve here.
3. If the status request gets no answer, check queues and the integration layer for messages held in error or on a poison queue.
4. When the payment passes the SLA (240 minutes by default), escalate to operations. Operations investigates with the counterparty and decides whether to cancel and resubmit.

Default action (STUCK): RETRY_LATER
