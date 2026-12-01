# Incorrect or invalid creditor account (AC01, AC03)

Applies to: AC01, AC03
Category: BENEFICIARY_DATA

## When it happens
The creditor agent cannot match the account in the payment to an account it holds. Typical causes are a typo in the account number or IBAN, a wrong check digit, or an account number sent in the wrong field.

## Handling
1. Check the original instruction from the customer (channel record, file or form). If the customer supplied the correct account and the bank corrupted it in mapping or enrichment, repair the field and resubmit with a new end-to-end reference link to the original.
2. If the customer supplied the wrong account, do not guess a correction. Contact the ordering customer and ask them to confirm the beneficiary account.
3. If the customer cannot be reached within 2 business days, return the funds to the originator.
4. Never change the beneficiary account based only on free text in the status report.

Default action (AC01): CONTACT_CUSTOMER
Default action (AC03): CONTACT_CUSTOMER
