import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  dismissMissedRun,
  isMissedRunDismissed,
  missedRunTaskKey,
  type MissedRunDismissals,
  type MissedRunWarning,
} from "@t3tools/client-runtime/scheduled-task-missed-runs";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, plural, part } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { Toast } from "../../components/ui/Toast";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentsWithScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { openSettings } from "../settings/settings-navigation";

export function MissedScheduledTasksPill() {
  const preferences = useAtomValue(mobilePreferencesAtom);
  return AsyncResult.isSuccess(preferences) &&
    preferences.value.missedScheduledTaskWarnings !== false ? (
    <MissedScheduledTasksNotice dismissals={preferences.value.missedRunDismissals ?? {}} />
  ) : null;
}

function MissedScheduledTasksNotice({ dismissals }: { readonly dismissals: MissedRunDismissals }) {
  const gt = useGT();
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
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const [expanded, setExpanded] = useState(false);
  const visible = runs.filter((run) => !isMissedRunDismissed(dismissals, run));
  if (!visible.length) return null;

  return (
    <Toast
      message={gt`${plural(
        { count: visible.length },
        {
          one: part`${{ count: visible.length }} missed scheduled task`,
          other: part`${{ count: visible.length }} missed scheduled tasks`,
        },
      )}`}
      tone="warning"
      singleLine
      expanded={expanded}
      onExpandedChange={setExpanded}
    >
      <ScrollView nestedScrollEnabled className="max-h-48">
        {visible.map((run) => (
          <MissedRunRow
            key={missedRunTaskKey(run)}
            run={run}
            machine={presentations.get(run.environmentId)?.entry.target.label ?? run.environmentId}
            onReview={() => setExpanded(false)}
            onDismiss={() => {
              if (visible.length === 1) setExpanded(false);
              void savePreferences({
                transform: (current) => ({
                  missedRunDismissals: dismissMissedRun(current.missedRunDismissals ?? {}, run),
                }),
              });
            }}
          />
        ))}
      </ScrollView>
    </Toast>
  );
}

const missedTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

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
  const navigation = useNavigation();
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
      Dialog.alert(gt`Could not run task`, String(squashAtomCommandFailure(result)));
    }
    if (result._tag === "Success" && result.value.task.lastRunStatus === "failed") {
      Dialog.alert(gt`Could not run task`, result.value.task.lastRunError ?? undefined);
    }
  };

  return (
    <View className="gap-1 border-t border-border-subtle py-2">
      <AppText className="font-t3-medium text-foreground">{run.title}</AppText>
      <AppText textRole="footnote" className="text-foreground-muted">
        {gt`Missed on ${{ machine }} at ${{ time: missedTime.format(new Date(run.missedRunAt)) }}`}
      </AppText>
      <View className="flex-row flex-wrap gap-x-4">
        <WarningAction
          label={gt`Review task`}
          onPress={() => {
            onReview();
            openSettings(navigation, "SettingsScheduledTasks", {
              review: { environmentId: run.environmentId, taskId: run.id },
            });
          }}
        />
        {canRun ? (
          <WarningAction label={gt`Run now`} disabled={busy} onPress={() => void launch()} />
        ) : null}
        <WarningAction label={gt`Dismiss`} onPress={onDismiss} />
      </View>
    </View>
  );
}

function WarningAction(props: {
  readonly label: string;
  readonly onPress: () => void;
  readonly disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={props.disabled ?? false}
      onPress={props.onPress}
      className="min-h-11 justify-center active:opacity-70 disabled:opacity-50"
    >
      <AppText textRole="footnote" className="font-t3-medium text-primary-text">
        {props.label}
      </AppText>
    </Pressable>
  );
}
