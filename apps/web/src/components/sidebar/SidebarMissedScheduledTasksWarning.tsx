import { useAtomValue } from "@effect/atom-react";
import {
  dismissMissedRun,
  isMissedRunDismissed,
  MissedRunDismissals,
  missedRunTaskKey,
  type MissedRunWarning,
} from "@t3tools/client-runtime/scheduled-task-missed-runs";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, plural, part } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useClientSettings, useClientSettingsHydrated } from "../../hooks/useSettings";
import { useAtomCommand } from "../../state/use-atom-command";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentsWithScope } from "../../state/session";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import { Button, InlineButton } from "../ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { stackedThreadToast } from "../ui/toast";

export function SidebarMissedScheduledTasksWarning() {
  const enabled = useClientSettings((settings) => settings.missedScheduledTaskWarnings);
  const hydrated = useClientSettingsHydrated();
  return hydrated && enabled ? <MissedScheduledTasksNotice /> : null;
}

function MissedScheduledTasksNotice() {
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const connected = [...presentations].flatMap(([environmentId, entry]) =>
    entry.connection.phase === "connected" &&
    entry.serverConfig?.environment.capabilities.scheduledTaskMissedRuns === true
      ? [{ environmentId }]
      : [],
  );
  const readable = useEnvironmentsWithScope(connected, AuthOrchestrationReadScope);
  const runs = useAtomValue(
    serverEnvironment.scheduledTaskMissedRuns(JSON.stringify([...readable])),
  );
  const [dismissals, setDismissals] = useLocalStorage(
    "t3code:missed-scheduled-task-dismissals",
    {},
    MissedRunDismissals,
  );
  const visible = runs.filter((run) => !isMissedRunDismissed(dismissals, run));
  if (!visible.length) return null;

  return (
    <MissedRunsPopover
      runs={visible}
      machineLabel={(run) =>
        presentations.get(run.environmentId)?.entry.target.label ?? run.environmentId
      }
      dismiss={(run) => setDismissals((current) => dismissMissedRun(current, run))}
    />
  );
}

function MissedRunsPopover({
  runs,
  machineLabel,
  dismiss,
}: {
  readonly runs: readonly MissedRunWarning[];
  readonly machineLabel: (run: MissedRunWarning) => string;
  readonly dismiss: (run: MissedRunWarning) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className="mx-(--sidebar-row-content-inset) shrink-0">
        <PopoverTrigger
          render={<Button variant="warning-outline" size="xs" className="w-full justify-start" />}
        >
          <TriangleAlertIcon />
          <span className="truncate">
            {gt`${plural(
              { count: runs.length },
              {
                one: part`${{ count: runs.length }} missed scheduled task`,
                other: part`${{ count: runs.length }} missed scheduled tasks`,
              },
            )}`}
          </span>
        </PopoverTrigger>
      </div>
      <PopoverPopup side="top" align="start" padding="compact" width="md">
        <PopoverTitle>
          <T>Missed scheduled tasks</T>
        </PopoverTitle>
        <ul className="mt-2 max-h-[45vh] divide-y divide-border/60 overflow-y-auto">
          {runs.map((run) => (
            <MissedRunRow
              key={missedRunTaskKey(run)}
              run={run}
              machine={machineLabel(run)}
              onReview={() => setOpen(false)}
              onDismiss={() => dismiss(run)}
            />
          ))}
        </ul>
      </PopoverPopup>
    </Popover>
  );
}

function MissedRunRow({
  run,
  machine,
  onReview,
  onDismiss,
}: {
  readonly run: MissedRunWarning;
  readonly machine: string;
  readonly onReview: () => void;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const canRun = useAtomValue(
    serverEnvironment.runScheduledTaskNow.permissionAtom(run.environmentId),
  );
  const runNow = useAtomCommand(serverEnvironment.runScheduledTaskNow, {
    label: "scheduled task run now",
    reportFailure: false,
  });
  const [busy, setBusy] = useState(false);
  const launch = async () => {
    if (busy || !canRun) return;
    setBusy(true);
    const result = await runNow({ environmentId: run.environmentId, input: { id: run.id } });
    setBusy(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      stackedThreadToast({
        type: "error",
        title: gt`Could not run task`,
        description: String(squashAtomCommandFailure(result)),
      });
    }
    if (result._tag === "Success" && result.value.task.lastRunStatus === "failed") {
      stackedThreadToast({
        type: "error",
        title: gt`Could not run task`,
        ...(result.value.task.lastRunError === null
          ? {}
          : { description: result.value.task.lastRunError }),
      });
    }
  };
  return (
    <li className="min-w-0 space-y-1 py-2">
      <p className="break-words text-sm font-medium">{run.title}</p>
      <p className="break-words text-xs text-muted-foreground">
        {gt`Missed on ${{ machine }} at ${{ time: formatDateTimeTimestamp(run.missedRunAt, timestampFormat) }}`}
      </p>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        <InlineButton
          onClick={() => {
            onReview();
            void navigate({
              to: "/settings/scheduled-tasks",
              search: {
                machine: run.environmentId,
                environmentId: run.environmentId,
                taskId: run.id,
                reviewMissedRun: true,
              },
            });
          }}
        >
          <T>Review task</T>
        </InlineButton>
        {canRun ? (
          <InlineButton disabled={busy} onClick={() => void launch()}>
            <T>Run now</T>
          </InlineButton>
        ) : null}
        <InlineButton onClick={onDismiss}>
          <T>Dismiss</T>
        </InlineButton>
      </div>
    </li>
  );
}
