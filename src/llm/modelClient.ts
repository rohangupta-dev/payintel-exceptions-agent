export interface ModelRequest {
  system: string;
  user: string;
  maxTokens?: number;
}

export interface ModelResponse {
  text: string;
  inputTokens: number;
  outputTokens: number;
  /** Set when a Bedrock guardrail intervened on input or output. */
  guardrailIntervened?: boolean;
}

export interface ModelClient {
  readonly modelId: string;
  converse(req: ModelRequest): Promise<ModelResponse>;
}

/** Price per million tokens, from env so the numbers match your region and model (see Amazon Bedrock pricing). */
export function costUsd(inputTokens: number, outputTokens: number): number {
  const pin = Number(process.env.PRICE_INPUT_PER_MTOK ?? "0");
  const pout = Number(process.env.PRICE_OUTPUT_PER_MTOK ?? "0");
  return (inputTokens * pin + outputTokens * pout) / 1_000_000;
}
