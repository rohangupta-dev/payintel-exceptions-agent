import { SFNClient, SendTaskSuccessCommand, StartExecutionCommand } from "@aws-sdk/client-sfn";
import { PublishCommand, SNSClient } from "@aws-sdk/client-sns";
import { bedrockFromEnv } from "./llm/bedrockClient.js";
import { BedrockKbRetriever } from "./retrieval/bedrockKbRetriever.js";
import { LocalRetriever } from "./retrieval/localRetriever.js";
import type { Ports } from "./service.js";
import { DynamoCaseRepo } from "./store/repo.js";

let cached: Ports | undefined;

/** Builds the AWS-backed ports once per Lambda container. */
export function awsPorts(withAgent: boolean): Ports {
  if (cached) return withAgent ? attachAgent(cached) : cached;
  const sfn = new SFNClient({});
  const sns = new SNSClient({});
  const ports: Ports = {
    repo: new DynamoCaseRepo(),
    async startWorkflow(exceptionId) {
      await sfn.send(
        new StartExecutionCommand({
          stateMachineArn: process.env.STATE_MACHINE_ARN,
          name: exceptionId,
          input: JSON.stringify({ exceptionId }),
        }),
      );
    },
    async completeTask(taskToken, output) {
      await sfn.send(new SendTaskSuccessCommand({ taskToken, output: JSON.stringify(output) }));
    },
    async notify(subject, message) {
      if (!process.env.TOPIC_ARN) return;
      await sns.send(new PublishCommand({ TopicArn: process.env.TOPIC_ARN, Subject: subject.slice(0, 99), Message: message }));
    },
  };
  cached = ports;
  return withAgent ? attachAgent(ports) : ports;
}

function attachAgent(ports: Ports): Ports {
  ports.model ??= bedrockFromEnv();
  ports.retriever ??= process.env.KNOWLEDGE_BASE_ID
    ? new BedrockKbRetriever(process.env.KNOWLEDGE_BASE_ID, process.env.BEDROCK_REGION)
    : new LocalRetriever();
  return ports;
}
