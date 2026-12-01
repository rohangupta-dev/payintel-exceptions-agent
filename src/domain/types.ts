import { z } from "zod";

/** What ops can do with a payment exception. The model may only pick from the actions allowed for the reason code. */
export const ACTIONS = [
  "REPAIR_AND_RESUBMIT",
  "RETRY_LATER",
  "RETURN_TO_ORIGINATOR",
  "CONTACT_CUSTOMER",
  "CANCEL_DUPLICATE",
  "ESCALATE_COMPLIANCE",
  "ESCALATE_OPS",
] as const;
export type Action = (typeof ACTIONS)[number];

export const CATEGORIES = [
  "BENEFICIARY_DATA",
  "DEBTOR_FUNDS",
  "COMPLIANCE",
  "DUPLICATE",
  "TECHNICAL",
  "FORMAT",
  "CUSTOMER_REQUEST",
  "UNKNOWN",
] as const;
export type Category = (typeof CATEGORIES)[number];

export type ExceptionKind = "REJECTED" | "STUCK";

/** Normalised view of a payment exception, whatever the source (pacs.002 reject or a stuck-payment alert). */
export interface PaymentException {
  exceptionId: string;
  kind: ExceptionKind;
  endToEndId: string;
  /** ISO 20022 ExternalStatusReason1Code, e.g. AC04. Absent for stuck payments. */
  reasonCode?: string;
  /** Free-text additional info from the status report (may contain PII; masked before any model call). */
  additionalInfo?: string;
  amount: number;
  currency: string;
  /** For STUCK payments: minutes since last status change. */
  ageMinutes?: number;
  /** Last known status, e.g. PDNG, ACSP. */
  lastStatus?: string;
  receivedAt: string;
}

export interface RunbookChunk {
  id: string;
  title: string;
  text: string;
  score: number;
}

/** Structured output the model must return. Validated with zod; anything invalid is escalated, never executed. */
export const RecommendationSchema = z.object({
  action: z.enum(ACTIONS),
  rationale: z.string().min(10).max(1200),
  citations: z.array(z.string()).min(1),
  confidence: z.number().min(0).max(1),
  customerMessageDraft: z.string().max(800).optional(),
});
export type ModelRecommendation = z.infer<typeof RecommendationSchema>;

export interface Triage {
  exceptionId: string;
  category: Category;
  allowedActions: Action[];
  recommendation: ModelRecommendation;
  /** True when policy forced the result (compliance, invalid model output, high amount) rather than the model. */
  policyOverride?: string;
  /** Number of human approvals required before execution. */
  approvalsRequired: 1 | 2;
  retrievedChunkIds: string[];
  usage: { inputTokens: number; outputTokens: number; costUsd: number; latencyMs: number; modelId: string };
}
