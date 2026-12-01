# Closed creditor account (AC04)

Applies to: AC04
Category: BENEFICIARY_DATA

## When it happens
The beneficiary account existed but has been closed. Resubmitting to the same account will fail again.

## Handling
1. Do not resubmit to the same account.
2. Return the funds to the originator and credit the debtor account.
3. Notify the ordering customer that the beneficiary account is closed and that they need new beneficiary details before paying again.
4. If the same beneficiary appears in a standing order or recurring file, flag the recurring instruction for review.

Default action (AC04): RETURN_TO_ORIGINATOR
