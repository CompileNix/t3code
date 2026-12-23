import { EnvironmentId, IsoDateTime, ScheduledTaskId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { dismissMissedRun, isMissedRunDismissed } from "./scheduledTaskMissedRuns.ts";

const run = {
  environmentId: EnvironmentId.make("build-machine"),
  id: ScheduledTaskId.make("task:daily"),
  title: "Daily summary",
  missedRunAt: IsoDateTime.make("2026-12-01T10:00:00.000Z"),
};

it("dismisses only the current occurrence of a missed run", () => {
  const dismissals = dismissMissedRun({}, run);

  expect(isMissedRunDismissed({}, run)).toBe(false);
  expect(isMissedRunDismissed(dismissals, run)).toBe(true);
  expect(
    isMissedRunDismissed(dismissals, {
      ...run,
      missedRunAt: IsoDateTime.make("2026-12-02T10:00:00.000Z"),
    }),
  ).toBe(false);
});

it("keeps the same task on another machine visible", () => {
  const dismissals = dismissMissedRun({}, run);

  expect(
    isMissedRunDismissed(dismissals, { ...run, environmentId: EnvironmentId.make("laptop") }),
  ).toBe(false);
});
