# Timeouts, offline agents and cut-off (AB05, AB06, AB08, TM01)

Applies to: AB05, AB06, AB08, TM01
Category: TECHNICAL

## When it happens
AB05, AB06: the creditor agent or instructed agent did not respond in time.
AB08: the creditor agent is offline.
TM01: the payment arrived after the cut-off time.

## Handling
1. Check the scheme or network status page for outages.
2. Retry after the outage clears or at the next settlement window. For instant payments, retry once; if it fails again, offer the customer a standard credit transfer.
3. TM01: resubmit with the next business day as execution date and inform the customer if the payment was time-critical.
4. If more than 20 payments time out against the same agent within 15 minutes, escalate to operations and raise an incident.

Default action (AB05): RETRY_LATER
Default action (AB06): RETRY_LATER
Default action (AB08): RETRY_LATER
Default action (TM01): RETRY_LATER
