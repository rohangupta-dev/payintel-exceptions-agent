import { XMLParser } from "fast-xml-parser";
import { randomUUID } from "node:crypto";
import type { PaymentException } from "./types.js";

const parser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseTagValue: false,
  // Hardening: no entity expansion from untrusted XML.
  processEntities: false,
});

function first<T>(v: T | T[] | undefined): T | undefined {
  return Array.isArray(v) ? v[0] : v;
}

/**
 * Parses an ISO 20022 pacs.002 (FIToFIPaymentStatusReport) and returns one exception per rejected transaction (TxSts=RJCT).
 * Supports the common pacs.002.001.10+ layout: Document/FIToFIPmtStsRpt/TxInfAndSts.
 */
export function parsePacs002(xml: string, now: Date = new Date()): PaymentException[] {
  if (xml.length > 1_000_000) throw new Error("pacs.002 message too large");
  const doc = parser.parse(xml);
  const rpt = doc?.Document?.FIToFIPmtStsRpt;
  if (!rpt) throw new Error("Not a pacs.002 FIToFIPmtStsRpt document");

  const txs = rpt.TxInfAndSts ? (Array.isArray(rpt.TxInfAndSts) ? rpt.TxInfAndSts : [rpt.TxInfAndSts]) : [];
  const out: PaymentException[] = [];
  for (const tx of txs) {
    if (String(tx.TxSts ?? "") !== "RJCT") continue;
    const rsn = first(tx.StsRsnInf);
    const amtNode = tx.OrgnlTxRef?.IntrBkSttlmAmt ?? tx.OrgnlTxRef?.Amt?.InstdAmt;
    const amount = Number(typeof amtNode === "object" ? amtNode["#text"] : amtNode);
    const currency = typeof amtNode === "object" ? String(amtNode["@_Ccy"] ?? "EUR") : "EUR";
    const addtl = rsn?.AddtlInf;
    out.push({
      exceptionId: randomUUID(),
      kind: "REJECTED",
      endToEndId: String(tx.OrgnlEndToEndId ?? "UNKNOWN"),
      reasonCode: rsn?.Rsn?.Cd ? String(rsn.Rsn.Cd) : rsn?.Rsn?.Prtry ? String(rsn.Rsn.Prtry) : undefined,
      additionalInfo: addtl ? (Array.isArray(addtl) ? addtl.join(" ") : String(addtl)) : undefined,
      amount: Number.isFinite(amount) ? amount : 0,
      currency,
      lastStatus: "RJCT",
      receivedAt: now.toISOString(),
    });
  }
  return out;
}
