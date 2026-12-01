import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { RunbookChunk } from "../domain/types.js";
import type { Retriever } from "./retriever.js";

interface Doc {
  id: string;
  title: string;
  text: string;
  appliesTo: Set<string>;
  tf: Map<string, number>;
  len: number;
}

const tokenize = (s: string) => s.toLowerCase().match(/[a-z0-9]+/g) ?? [];

/**
 * BM25 over the markdown runbooks bundled with the code, plus a strong boost when the
 * runbook's "Applies to:" line names the reason code. Used for local runs, offline evals and
 * as the fallback in Lambda when no Bedrock Knowledge Base is configured.
 */
export class LocalRetriever implements Retriever {
  private readonly docs: Doc[];
  private readonly df = new Map<string, number>();
  private readonly avgLen: number;

  constructor(dir: string = process.env.RUNBOOK_DIR ?? join(process.cwd(), "runbooks")) {
    this.docs = readdirSync(dir)
      .filter((f) => f.endsWith(".md"))
      .sort()
      .map((f) => {
        const text = readFileSync(join(dir, f), "utf8");
        const title = text.match(/^#\s+(.+)$/m)?.[1] ?? f;
        const applies = text.match(/^Applies to:\s*(.+)$/m)?.[1] ?? "";
        const toks = tokenize(text);
        const tf = new Map<string, number>();
        for (const t of toks) tf.set(t, (tf.get(t) ?? 0) + 1);
        return {
          id: f.replace(/\.md$/, ""),
          title,
          text,
          appliesTo: new Set(applies.split(/[,\s]+/).filter(Boolean).map((c) => c.toUpperCase())),
          tf,
          len: toks.length,
        };
      });
    for (const d of this.docs) for (const t of d.tf.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
    this.avgLen = this.docs.reduce((a, d) => a + d.len, 0) / Math.max(1, this.docs.length);
  }

  async retrieve(query: string, k = 3): Promise<RunbookChunk[]> {
    const q = tokenize(query);
    const codes = new Set((query.match(/\b[A-Z]{2}\d{2}\b|\b[A-Z]{4,5}\b/g) ?? []).map((c) => c.toUpperCase()));
    const N = this.docs.length;
    const k1 = 1.2;
    const b = 0.75;
    const scored = this.docs.map((d) => {
      let s = 0;
      for (const t of q) {
        const f = d.tf.get(t);
        if (!f) continue;
        const idf = Math.log(1 + (N - (this.df.get(t) ?? 0) + 0.5) / ((this.df.get(t) ?? 0) + 0.5));
        s += (idf * f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.len) / this.avgLen));
      }
      for (const c of codes) if (d.appliesTo.has(c)) s += 25;
      return { id: d.id, title: d.title, text: d.text, score: s };
    });
    return scored
      .filter((c) => c.score > 0)
      .sort((a, z) => z.score - a.score)
      .slice(0, k);
  }
}
