import { BedrockAgentRuntimeClient, RetrieveCommand } from "@aws-sdk/client-bedrock-agent-runtime";
import type { RunbookChunk } from "../domain/types.js";
import type { Retriever } from "./retriever.js";

/**
 * Retrieves runbook chunks from an Amazon Bedrock Knowledge Base whose data source is the runbooks S3 bucket.
 * The chunk id is the runbook file name (without .md), so citations line up with the local retriever and the evals.
 */
export class BedrockKbRetriever implements Retriever {
  private readonly client: BedrockAgentRuntimeClient;

  constructor(
    private readonly knowledgeBaseId: string,
    region?: string,
  ) {
    this.client = new BedrockAgentRuntimeClient({ region });
  }

  async retrieve(query: string, k = 3): Promise<RunbookChunk[]> {
    const res = await this.client.send(
      new RetrieveCommand({
        knowledgeBaseId: this.knowledgeBaseId,
        retrievalQuery: { text: query },
        retrievalConfiguration: { vectorSearchConfiguration: { numberOfResults: k, overrideSearchType: "HYBRID" } },
      }),
    );
    return (res.retrievalResults ?? []).map((r, i) => {
      const uri = r.location?.s3Location?.uri ?? `kb-result-${i}`;
      const id = uri.split("/").pop()!.replace(/\.md$/, "");
      const text = r.content?.text ?? "";
      return { id, title: text.match(/^#\s+(.+)$/m)?.[1] ?? id, text, score: r.score ?? 0 };
    });
  }
}
