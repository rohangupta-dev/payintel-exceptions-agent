import type { Action, Category } from "./types.js";

export interface ReasonCodeInfo {
  code: string;
  name: string;
  category: Category;
  /** Actions ops may take for this code. The model chooses among these only. */
  allowedActions: Action[];
  /** If true, the model is not consulted for the decision: policy routes straight to a human team. */
  policyOnly?: boolean;
}

/**
 * Subset of ISO 20022 ExternalStatusReason1Code values seen most often in payment operations.
 * Names follow the ISO external code list.
 */
const CODES: ReasonCodeInfo[] = [
  { code: "AC01", name: "IncorrectAccountNumber", category: "BENEFICIARY_DATA", allowedActions: ["REPAIR_AND_RESUBMIT", "CONTACT_CUSTOMER", "RETURN_TO_ORIGINATOR"] },
  { code: "AC03", name: "InvalidCreditorAccountNumber", category: "BENEFICIARY_DATA", allowedActions: ["REPAIR_AND_RESUBMIT", "CONTACT_CUSTOMER", "RETURN_TO_ORIGINATOR"] },
  { code: "AC04", name: "ClosedAccountNumber", category: "BENEFICIARY_DATA", allowedActions: ["CONTACT_CUSTOMER", "RETURN_TO_ORIGINATOR"] },
  { code: "AC06", name: "BlockedAccount", category: "BENEFICIARY_DATA", allowedActions: ["CONTACT_CUSTOMER", "RETURN_TO_ORIGINATOR", "ESCALATE_OPS"] },
  { code: "BE04", name: "MissingCreditorAddress", category: "BENEFICIARY_DATA", allowedActions: ["REPAIR_AND_RESUBMIT", "CONTACT_CUSTOMER"] },
  { code: "RC01", name: "BankIdentifierIncorrect", category: "BENEFICIARY_DATA", allowedActions: ["REPAIR_AND_RESUBMIT", "CONTACT_CUSTOMER"] },
  { code: "RR01", name: "MissingDebtorAccountOrIdentification", category: "FORMAT", allowedActions: ["REPAIR_AND_RESUBMIT", "ESCALATE_OPS"] },
  { code: "FF01", name: "InvalidFileFormat", category: "FORMAT", allowedActions: ["REPAIR_AND_RESUBMIT", "ESCALATE_OPS"] },
  { code: "AM04", name: "InsufficientFunds", category: "DEBTOR_FUNDS", allowedActions: ["RETRY_LATER", "CONTACT_CUSTOMER", "RETURN_TO_ORIGINATOR"] },
  { code: "AM05", name: "Duplication", category: "DUPLICATE", allowedActions: ["CANCEL_DUPLICATE", "ESCALATE_OPS"] },
  { code: "DUPL", name: "DuplicatePayment", category: "DUPLICATE", allowedActions: ["CANCEL_DUPLICATE", "ESCALATE_OPS"] },
  { code: "AB05", name: "TimeoutCreditorAgent", category: "TECHNICAL", allowedActions: ["RETRY_LATER", "ESCALATE_OPS"] },
  { code: "AB06", name: "TimeoutInstructedAgent", category: "TECHNICAL", allowedActions: ["RETRY_LATER", "ESCALATE_OPS"] },
  { code: "AB08", name: "OfflineCreditorAgent", category: "TECHNICAL", allowedActions: ["RETRY_LATER", "ESCALATE_OPS"] },
  { code: "TM01", name: "InvalidCutOffTime", category: "TECHNICAL", allowedActions: ["RETRY_LATER", "CONTACT_CUSTOMER"] },
  { code: "CUST", name: "RequestedByCustomer", category: "CUSTOMER_REQUEST", allowedActions: ["RETURN_TO_ORIGINATOR", "CONTACT_CUSTOMER"] },
  { code: "AG01", name: "TransactionForbidden", category: "COMPLIANCE", allowedActions: ["ESCALATE_COMPLIANCE"], policyOnly: true },
  { code: "RR04", name: "RegulatoryReason", category: "COMPLIANCE", allowedActions: ["ESCALATE_COMPLIANCE"], policyOnly: true },
  { code: "MS02", name: "NotSpecifiedReasonCustomerGenerated", category: "UNKNOWN", allowedActions: ["CONTACT_CUSTOMER", "ESCALATE_OPS"] },
  { code: "MS03", name: "NotSpecifiedReasonAgentGenerated", category: "UNKNOWN", allowedActions: ["RETRY_LATER", "ESCALATE_OPS"] },
  { code: "NARR", name: "Narrative", category: "UNKNOWN", allowedActions: ["REPAIR_AND_RESUBMIT", "RETRY_LATER", "CONTACT_CUSTOMER", "RETURN_TO_ORIGINATOR", "ESCALATE_OPS"] },
];

const BY_CODE = new Map(CODES.map((c) => [c.code, c]));

export const STUCK_INFO: ReasonCodeInfo = {
  code: "STUCK",
  name: "NoStatusWithinSla",
  category: "TECHNICAL",
  allowedActions: ["RETRY_LATER", "ESCALATE_OPS"],
};

const UNKNOWN_INFO: ReasonCodeInfo = {
  code: "UNKNOWN",
  name: "UnknownReasonCode",
  category: "UNKNOWN",
  allowedActions: ["ESCALATE_OPS"],
};

export function lookupReason(code: string | undefined): ReasonCodeInfo {
  if (!code) return UNKNOWN_INFO;
  return BY_CODE.get(code.toUpperCase()) ?? { ...UNKNOWN_INFO, code: code.toUpperCase() };
}

export function allReasonCodes(): ReasonCodeInfo[] {
  return [...CODES];
}
