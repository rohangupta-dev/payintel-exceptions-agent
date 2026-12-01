/**
 * First-line PII masking before any text reaches a model or a log.
 * Amazon Bedrock Guardrails (sensitive-information filter) is the second line, configured in the CDK stack.
 */
const RULES: Array<[RegExp, string]> = [
  [/\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){2,7}(?:\s?[A-Z0-9]{1,4})?\b/g, "[IBAN]"],
  [/\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, "[EMAIL]"],
  [/\+?\d[\d\s-]{7,}\d/g, "[NUMBER]"],
];

export function maskPii(text: string | undefined): string | undefined {
  if (text === undefined) return undefined;
  let out = text;
  for (const [re, label] of RULES) out = out.replace(re, label);
  return out;
}
