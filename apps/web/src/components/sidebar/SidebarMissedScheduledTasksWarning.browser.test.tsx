import { EnvironmentId, IsoDateTime, ScheduledTaskId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { SidebarMissedScheduledTasksWarning } from "./SidebarMissedScheduledTasksWarning";

const state = vi.hoisted(() => ({
  enabled: true,
  environmentId: "test-environment",
  canRun: false,
  missedRunAt: "2026-12-01T10:00:00.000Z",
  runNow: vi.fn(),
}));

const environmentId = EnvironmentId.make(state.environmentId);
const warning = {
  environmentId,
  id: ScheduledTaskId.make("task:daily"),
  title: "Daily summary",
  missedRunAt: IsoDateTime.make("2026-12-01T10:00:00.000Z"),
};
vi.mock("../../state/presentation", () => ({
  environmentPresentations: {
    get presentationsAtom() {
      return Atom.make(
        new Map([
          [
            environmentId,
            {
              connection: { phase: "connected" },
              serverConfig: { environment: { capabilities: { scheduledTaskMissedRuns: true } } },
              entry: { target: { label: "Build machine" } },
            },
          ],
        ]),
      );
    },
  },
}));
vi.mock("../../state/session", () => ({
  useEnvironmentsWithScope: () => new Set([environmentId]),
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    scheduledTaskMissedRuns: () =>
      Atom.make([{ ...warning, missedRunAt: IsoDateTime.make(state.missedRunAt) }]),
    runScheduledTaskNow: { permissionAtom: () => Atom.make(state.canRun) },
  },
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => state.runNow }));
vi.mock("../../hooks/useSettings", () => ({
  useClientSettings: (select: (settings: object) => unknown) =>
    select({ missedScheduledTaskWarnings: state.enabled, timestampFormat: "locale" }),
  useClientSettingsHydrated: () => true,
}));

it("dismisses only the current occurrence and gates Run now by permission", async () => {
  const storageKey = "t3code:missed-scheduled-task-dismissals";
  using _cleanup = { [Symbol.dispose]: () => localStorage.removeItem(storageKey) };
  localStorage.removeItem(storageKey);
  state.missedRunAt = warning.missedRunAt;
  state.enabled = true;
  state.canRun = false;
  state.runNow
    .mockReset()
    .mockResolvedValue({ _tag: "Success", value: { task: { lastRunStatus: "succeeded" } } });
  await using screen = await render(<SidebarMissedScheduledTasksWarning />);
  const pill = screen.getByRole("button", { name: "1 missed scheduled task" });
  await userEvent.click(pill);
  await expect.element(page.getByRole("dialog").getByText("Daily summary")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Run now" })).not.toBeInTheDocument();
  await userEvent.click(page.getByRole("button", { name: "Dismiss" }));
  await expect.element(pill).not.toBeInTheDocument();

  state.missedRunAt = "2026-12-02T10:00:00.000Z";
  state.canRun = true;
  await screen.rerender(<SidebarMissedScheduledTasksWarning key="reopened" />);
  await userEvent.click(pill);
  await userEvent.click(page.getByRole("button", { name: "Run now" }));
  expect(state.runNow).toHaveBeenCalledExactlyOnceWith({
    environmentId,
    input: { id: warning.id },
  });

  state.enabled = false;
  await screen.rerender(<SidebarMissedScheduledTasksWarning key="disabled" />);
  await expect.element(pill).not.toBeInTheDocument();
});
