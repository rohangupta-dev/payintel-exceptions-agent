import { finalize, requestApproval, runTriage } from "../service.js";
import { awsPorts } from "../wiring.js";

type WorkerEvent =
  | { step: "triage"; exceptionId: string }
  | { step: "requestApproval"; exceptionId: string; taskToken: string }
  | { step: "finalize"; exceptionId: string; decision: "APPROVE" | "REJECT" | "TIMEOUT" };

/** Step Functions tasks. One Lambda, dispatched on `step`, so the agent code and its IAM permissions live in one place. */
export async function handler(event: WorkerEvent) {
  const p = awsPorts(event.step === "triage");
  switch (event.step) {
    case "triage":
      return runTriage(event.exceptionId, p);
    case "requestApproval":
      await requestApproval(event.exceptionId, event.taskToken, p);
      return { ok: true };
    case "finalize":
      return finalize(event.exceptionId, event.decision, p);
  }
}
