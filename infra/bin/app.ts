import { App, Tags } from "aws-cdk-lib";
import { ExceptionsAgentStack } from "../lib/stack.js";

const app = new App();
const ctx = (k: string) => app.node.tryGetContext(k) as string | undefined;

const stack = new ExceptionsAgentStack(app, "PayIntelExceptionsAgent", {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: process.env.CDK_DEFAULT_REGION },
  // Check the model or inference-profile id is enabled for your account and region in the Bedrock console.
  modelId: ctx("modelId") ?? "eu.anthropic.claude-haiku-4-5-20251001-v1:0",
  bedrockRegion: ctx("bedrockRegion"),
  knowledgeBaseId: ctx("knowledgeBaseId"),
  notifyEmail: ctx("notifyEmail"),
  priceInputPerMTok: ctx("priceInputPerMTok"),
  priceOutputPerMTok: ctx("priceOutputPerMTok"),
});
Tags.of(stack).add("project", "payintel-exceptions-agent");
