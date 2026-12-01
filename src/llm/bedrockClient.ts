import { BedrockRuntimeClient, ConverseCommand } from "@aws-sdk/client-bedrock-runtime";
import type { ModelClient, ModelRequest, ModelResponse } from "./modelClient.js";

export interface BedrockOptions {
  modelId: string;
  region?: string;
  guardrailId?: string;
  guardrailVersion?: string;
}

/** Amazon Bedrock Converse API client. Works with any Converse-capable model or cross-region inference profile. */
export class BedrockModelClient implements ModelClient {
  readonly modelId: string;
  private readonly client: BedrockRuntimeClient;
  private readonly guardrail?: { guardrailIdentifier: string; guardrailVersion: string };

  constructor(opts: BedrockOptions) {
    this.modelId = opts.modelId;
    this.client = new BedrockRuntimeClient({ region: opts.region, maxAttempts: 3 });
    if (opts.guardrailId) {
      this.guardrail = { guardrailIdentifier: opts.guardrailId, guardrailVersion: opts.guardrailVersion ?? "DRAFT" };
    }
  }

  async converse(req: ModelRequest): Promise<ModelResponse> {
    const res = await this.client.send(
      new ConverseCommand({
        modelId: this.modelId,
        system: [{ text: req.system }],
        messages: [{ role: "user", content: [{ text: req.user }] }],
        inferenceConfig: { maxTokens: req.maxTokens ?? 800, temperature: 0 },
        ...(this.guardrail ? { guardrailConfig: { ...this.guardrail, trace: "enabled" as const } } : {}),
      }),
    );
    const text = (res.output?.message?.content ?? []).map((c) => ("text" in c && c.text ? c.text : "")).join("");
    return {
      text,
      inputTokens: res.usage?.inputTokens ?? 0,
      outputTokens: res.usage?.outputTokens ?? 0,
      guardrailIntervened: res.stopReason === "guardrail_intervened",
    };
  }
}

export function bedrockFromEnv(): BedrockModelClient {
  const modelId = process.env.MODEL_ID;
  if (!modelId) throw new Error("MODEL_ID is not set");
  return new BedrockModelClient({
    modelId,
    region: process.env.BEDROCK_REGION ?? process.env.AWS_REGION,
    guardrailId: process.env.GUARDRAIL_ID || undefined,
    guardrailVersion: process.env.GUARDRAIL_VERSION || undefined,
  });
}
