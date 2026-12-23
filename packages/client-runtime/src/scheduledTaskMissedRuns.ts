import { type EnvironmentId, IsoDateTime } from "@t3tools/contracts/baseSchemas";
import type { ScheduledTaskMissedRuns } from "@t3tools/contracts/scheduledTask";
import * as Schema from "effect/Schema";

export const MissedRunDismissals = Schema.Record(Schema.String, IsoDateTime);
export type MissedRunDismissals = typeof MissedRunDismissals.Type;

export type MissedRunWarning = ScheduledTaskMissedRuns[number] & {
  readonly environmentId: EnvironmentId;
};

export function missedRunTaskKey(run: MissedRunWarning): string {
  return JSON.stringify([run.environmentId, run.id]);
}

export function isMissedRunDismissed(
  dismissals: MissedRunDismissals,
  run: MissedRunWarning,
): boolean {
  return dismissals[missedRunTaskKey(run)] === run.missedRunAt;
}

export function dismissMissedRun(
  dismissals: MissedRunDismissals,
  run: MissedRunWarning,
): MissedRunDismissals {
  return { ...dismissals, [missedRunTaskKey(run)]: run.missedRunAt };
}
