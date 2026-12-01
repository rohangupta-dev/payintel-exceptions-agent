import type { RunbookChunk } from "../domain/types.js";

export interface Retriever {
  retrieve(query: string, k?: number): Promise<RunbookChunk[]>;
}
