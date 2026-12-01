import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import type { Action, PaymentException, Triage } from "../domain/types.js";

export type CaseStatus = "RECEIVED" | "TRIAGED" | "AWAITING_APPROVAL" | "APPROVED" | "REJECTED" | "EXECUTED_SIMULATED" | "TIMED_OUT";

export interface Approval {
  approver: string;
  decision: "APPROVE" | "REJECT";
  overrideAction?: Action;
  comment?: string;
  at: string;
}

export interface CaseRecord {
  exceptionId: string;
  status: CaseStatus;
  exception: PaymentException;
  triage?: Triage;
  taskToken?: string;
  approvals: Approval[];
  finalAction?: Action;
  audit: Array<{ at: string; event: string; detail?: string }>;
  updatedAt: string;
}

export interface CaseRepo {
  get(id: string): Promise<CaseRecord | undefined>;
  put(rec: CaseRecord): Promise<void>;
  /** Optimistic update: fails if the stored updatedAt differs from expectedUpdatedAt. */
  update(rec: CaseRecord, expectedUpdatedAt: string): Promise<void>;
}

export class DynamoCaseRepo implements CaseRepo {
  private readonly doc = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
  constructor(private readonly table: string = process.env.TABLE_NAME ?? "") {
    if (!this.table) throw new Error("TABLE_NAME is not set");
  }

  async get(id: string): Promise<CaseRecord | undefined> {
    const r = await this.doc.send(new GetCommand({ TableName: this.table, Key: { exceptionId: id }, ConsistentRead: true }));
    return r.Item as CaseRecord | undefined;
  }

  async put(rec: CaseRecord): Promise<void> {
    await this.doc.send(new PutCommand({ TableName: this.table, Item: rec, ConditionExpression: "attribute_not_exists(exceptionId)" }));
  }

  async update(rec: CaseRecord, expectedUpdatedAt: string): Promise<void> {
    const { exceptionId, ...rest } = rec;
    const keys = Object.keys(rest).filter((k) => (rest as Record<string, unknown>)[k] !== undefined);
    await this.doc.send(
      new UpdateCommand({
        TableName: this.table,
        Key: { exceptionId },
        UpdateExpression: "SET " + keys.map((k) => `#${k} = :${k}`).join(", "),
        ConditionExpression: "#updatedAt = :expected",
        ExpressionAttributeNames: Object.fromEntries(keys.map((k) => [`#${k}`, k])),
        ExpressionAttributeValues: {
          ...Object.fromEntries(keys.map((k) => [`:${k}`, (rest as Record<string, unknown>)[k]])),
          ":expected": expectedUpdatedAt,
        },
      }),
    );
  }
}

export class InMemoryCaseRepo implements CaseRepo {
  readonly items = new Map<string, CaseRecord>();
  async get(id: string) {
    const r = this.items.get(id);
    return r ? structuredClone(r) : undefined;
  }
  async put(rec: CaseRecord) {
    if (this.items.has(rec.exceptionId)) throw new Error("exists");
    this.items.set(rec.exceptionId, structuredClone(rec));
  }
  async update(rec: CaseRecord, expectedUpdatedAt: string) {
    const cur = this.items.get(rec.exceptionId);
    if (!cur || cur.updatedAt !== expectedUpdatedAt) throw new Error("ConditionalCheckFailed");
    this.items.set(rec.exceptionId, structuredClone(rec));
  }
}
