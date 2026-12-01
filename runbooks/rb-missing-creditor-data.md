# Missing creditor address or incorrect bank identifier (BE04, RC01)

Applies to: BE04, RC01
Category: BENEFICIARY_DATA

## When it happens
BE04: the creditor's postal address is missing. Required for many cross-border payments and under structured-address rules.
RC01: the BIC or bank identifier is invalid or does not match the account.

## Handling
1. BE04: look up the creditor address in the customer's beneficiary register or the original instruction. If present, repair the structured address fields and resubmit.
2. RC01: derive the bank identifier from the IBAN using the bank directory. If the derived BIC is unambiguous, repair and resubmit.
3. If the data cannot be found or the derivation is ambiguous, contact the ordering customer for the correct details.
4. Record every repaired field in the case audit trail.

Default action (BE04): REPAIR_AND_RESUBMIT
Default action (RC01): REPAIR_AND_RESUBMIT
