import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parsePacs002 } from "../src/domain/pacs002.js";
import { lookupReason } from "../src/domain/reasonCodes.js";
import { maskPii } from "../src/guardrails/pii.js";
import { LocalRetriever } from "../src/retrieval/localRetriever.js";

describe("parsePacs002", () => {
  it("returns only rejected transactions with code, amount and currency", () => {
    const ex = parsePacs002(readFileSync("data/samples/pacs002-mixed.xml", "utf8"));
    expect(ex.map((e) => e.reasonCode)).toEqual(["AM04", "RR04", "BE04", "AC01"]);
    expect(ex[0]).toMatchObject({ kind: "REJECTED", endToEndId: "E2E-0101", amount: 850, currency: "EUR" });
    expect(ex[2]?.additionalInfo).toBe("Creditor postal address missing");
  });

  it("rejects documents that are not pacs.002", () => {
    expect(() => parsePacs002("<Document><Other/></Document>")).toThrow(/pacs.002/);
  });

  it("does not expand XML entities", () => {
    const xml = `<?xml version="1.0"?><!DOCTYPE d [<!ENTITY x "BOOM">]><Document><FIToFIPmtStsRpt><TxInfAndSts><OrgnlEndToEndId>&x;</OrgnlEndToEndId><TxSts>RJCT</TxSts></TxInfAndSts></FIToFIPmtStsRpt></Document>`;
    expect(parsePacs002(xml)[0]?.endToEndId).not.toBe("BOOM");
  });
});

describe("reason codes", () => {
  it("routes compliance codes to policy only", () => {
    expect(lookupReason("RR04")).toMatchObject({ category: "COMPLIANCE", policyOnly: true, allowedActions: ["ESCALATE_COMPLIANCE"] });
  });
  it("treats unknown codes as escalate-only", () => {
    expect(lookupReason("ZZ01")).toMatchObject({ category: "UNKNOWN", allowedActions: ["ESCALATE_OPS"] });
  });
});

describe("maskPii", () => {
  it("masks IBANs, emails and long numbers", () => {
    const out = maskPii("Pay NO93 8601 1117 947 or mail ola.nordmann@example.no, tel +47 912 34 567");
    expect(out).not.toMatch(/8601|ola\.nordmann|912/);
    expect(out).toContain("[IBAN]");
    expect(out).toContain("[EMAIL]");
  });
});

describe("LocalRetriever", () => {
  const r = new LocalRetriever();
  it("ranks the runbook that applies to the code first", async () => {
    expect((await r.retrieve("AC04 ClosedAccountNumber"))[0]?.id).toBe("rb-closed-account");
    expect((await r.retrieve("STUCK NoStatusWithinSla TECHNICAL"))[0]?.id).toBe("rb-stuck-payments");
    expect((await r.retrieve("TM01 InvalidCutOffTime"))[0]?.id).toBe("rb-timeouts");
  });
});
