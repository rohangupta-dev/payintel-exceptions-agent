# Insufficient funds (AM04)

Applies to: AM04
Category: DEBTOR_FUNDS

## When it happens
The debtor account did not have enough funds or credit line when the payment was settled.

## Handling
1. For scheduled or recurring payments, retry once later the same day or at the next settlement window, as agreed in the customer's terms.
2. If the retry also fails, inform the customer and return the payment.
3. For urgent or high-value payments, contact the customer before retrying so they can fund the account.

Default action (AM04): RETRY_LATER
