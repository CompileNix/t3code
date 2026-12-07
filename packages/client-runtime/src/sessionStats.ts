import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  isLiveSubagentShell,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import {
  addSessionStatsTotals,
  EMPTY_SESSION_STATS_TOTALS,
  type SessionStatsAgentTime,
  type SessionStatsRollup,
  type SessionStatsToolCategory,
  type SessionStatsTotals,
} from "@t3tools/contracts/sessionStats";
import type { UsageSummaryInput } from "@t3tools/contracts/usage";
import * as DateTime from "effect/DateTime";
import { mSource, msg, part, plural } from "gt-i18n";
import type { M, Msg } from "gt-i18n";

import { providerDriverDisplayName } from "./state/providerInstanceDisplay.ts";

export interface SessionStatsRow {
  /** The row's category; stable, so it serves as the list key. */
  readonly key: string;
  /** A `msg()`; resolve it with `m` where it renders. */
  readonly label: string | Msg;
  readonly value: number;
}

const TIME_LABELS: ReadonlyArray<readonly [keyof SessionStatsAgentTime, string | Msg]> = [
  ["reasoningMs", msg({ context: "agent time spent reasoning" })`Reasoning`],
  ["outputMs", msg({ context: "agent time spent writing output" })`Output`],
  ["toolMs", msg({ context: "agent time spent in tool calls" })`Tool calls`],
  ["otherMs", msg({ context: "agent time not otherwise classified" })`Model/other`],
];

const TOOL_LABELS: ReadonlyArray<readonly [SessionStatsToolCategory, string | Msg]> = [
  ["command", msg({ context: "tool call category: shell command" })`Command`],
  ["fileChange", msg({ context: "tool call category" })`File change`],
  ["search", msg({ context: "tool call category" })`Search`],
  ["web", msg({ context: "tool call category: web fetch or search" })`Web`],
  ["mcp", msg({ context: "tool call category" })`MCP/other`],
  ["subagent", msg({ context: "tool call category" })`Subagent`],
];

export function sessionStatsTimeRows(totals: SessionStatsTotals): ReadonlyArray<SessionStatsRow> {
  return TIME_LABELS.map(([key, label]) => ({ key, label, value: totals.agentTime[key] }));
}

/** Busiest first; categories never called are left out. */
export function sessionStatsToolRows(totals: SessionStatsTotals): ReadonlyArray<SessionStatsRow> {
  return TOOL_LABELS.map(([key, label]) => ({ key, label, value: totals.toolCalls[key] }))
    .filter((row) => row.value > 0)
    .sort((a, b) => b.value - a.value);
}

export function sessionStatsToolCallCount(totals: SessionStatsTotals): number {
  return Object.values(totals.toolCalls).reduce((sum, count) => sum + count, 0);
}

export function sessionStatsAgentTimeMs(totals: SessionStatsTotals): number {
  return Object.values(totals.agentTime).reduce((sum, ms) => sum + ms, 0);
}

export function sessionStatsWallTimeHint(resolve: M = mSource): string {
  return resolve(
    msg(
      "Includes waiting on subagents and delegated tasks, counted once when they overlap. Excludes time spent waiting for you.",
    ),
  );
}

export function sessionStatsAgentTimeHint(resolve: M = mSource): string {
  return resolve(
    msg(
      "Excludes time spent waiting for you. Agent time adds up every agent, so it can exceed wall time.",
    ),
  );
}

/** Why the numbers may be short of everything the session did, in display order. */
export function sessionStatsNotes(
  totals: SessionStatsTotals,
  resolve: M = mSource,
): ReadonlyArray<string> {
  const notes: Array<string> = [];
  const { turns, unreportedProviders, remoteDelegations } = totals;
  if (turns.total > 0 && turns.reported < turns.total) {
    notes.push(
      resolve(
        msg`Partial: ${{ reported: turns.reported }} of ${{ total: turns.total }} turns reported tokens.`,
      ),
    );
  }
  if (unreportedProviders.length > 0) {
    const providers = unreportedProviders.map(providerDriverDisplayName).join(", ");
    notes.push(resolve(msg`Tokens not reported by ${{ providers }}.`));
  }
  if (remoteDelegations > 0) {
    notes.push(
      resolve(
        msg`${plural(
          { count: remoteDelegations },
          {
            "=1": part`1 delegated task on another environment counts only toward wall time.`,
            other: part`${{ count: remoteDelegations }} delegated tasks on other environments count only toward wall time.`,
          },
        )}`,
      ),
    );
  }
  return notes;
}

export function combineSessionStatsTotals(
  rollups: ReadonlyArray<SessionStatsRollup>,
): SessionStatsTotals {
  return rollups.reduce(
    (sum, rollup) => addSessionStatsTotals(sum, rollup.totals),
    EMPTY_SESSION_STATS_TOTALS,
  );
}

/** Midnight that starts `day` (YYYY-MM-DD) in `timeZone`, plus `addDays`, as an ISO instant. */
function zonedDayStart(day: string, timeZone: string, addDays = 0): string {
  const calendarDay = DateTime.formatIso(
    DateTime.add(DateTime.makeUnsafe(`${day}T00:00:00.000Z`), { days: addDays }),
  ).slice(0, 10);
  const [year = 1970, month = 1, dayOfMonth = 1] = calendarDay.split("-").map(Number);
  return DateTime.formatIso(
    DateTime.makeZonedUnsafe(
      { year, month, day: dayOfMonth },
      { timeZone, adjustForTimeZone: true },
    ),
  );
}

/** The Usage page's window as the instants rollups filter turn ends by. */
export function sessionStatsRange(window: UsageSummaryInput): {
  readonly since: string;
  readonly until: string;
} {
  if (window.sinceTime !== undefined && window.untilTime !== undefined) {
    return { since: window.sinceTime, until: window.untilTime };
  }
  return {
    since: zonedDayStart(window.sinceDay, window.timeZone),
    until: zonedDayStart(window.untilDay, window.timeZone, 1),
  };
}

export function sessionStatsMissingEnvironmentsNote(
  count: number,
  resolve: M = mSource,
): string | null {
  if (count === 0) return null;
  return resolve(
    msg`${plural(
      { count },
      {
        "=1": part`1 environment is not included: it is offline or its server predates session stats.`,
        other: part`${{ count }} environments are not included: they are offline or their servers predate session stats.`,
      },
    )}`,
  );
}

type FamilyShell = Pick<
  OrchestrationV2ThreadShell,
  | "id"
  | "lineage"
  | "latestRunCompletedAt"
  | "activityRunStatus"
  | "status"
  | "pendingRuntimeRequest"
  | "pendingBackgroundTasks"
>;

/**
 * Changes when a run of the thread or of one of its subagent threads ends, or a live subagent
 * goes idle (shells may then leave it out), so a thread's session stats know to read again.
 */
export function sessionStatsRefreshKey(
  threads: ReadonlyArray<FamilyShell>,
  threadId: ThreadId,
): string {
  const children = new Map<ThreadId, Array<FamilyShell>>();
  let self: FamilyShell | undefined;
  for (const thread of threads) {
    if (thread.id === threadId) self = thread;
    const parent = thread.lineage.parentThreadId;
    if (parent === null || thread.lineage.relationshipToParent !== "subagent") continue;
    const siblings = children.get(parent) ?? [];
    siblings.push(thread);
    children.set(parent, siblings);
  }
  let latestCompletedAt = 0;
  let live = 0;
  const visited = new Set<ThreadId>();
  const visit = (thread: FamilyShell, isChild: boolean) => {
    if (visited.has(thread.id)) return;
    visited.add(thread.id);
    if (thread.latestRunCompletedAt != null) {
      latestCompletedAt = Math.max(
        latestCompletedAt,
        DateTime.toEpochMillis(thread.latestRunCompletedAt),
      );
    }
    if (isChild && isLiveSubagentShell(thread)) live += 1;
    for (const child of children.get(thread.id) ?? []) visit(child, true);
  };
  if (self !== undefined) visit(self, false);
  return `${latestCompletedAt}:${live}`;
}
