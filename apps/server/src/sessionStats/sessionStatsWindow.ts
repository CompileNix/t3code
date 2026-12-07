import type { TurnTokenUsage } from "@t3tools/contracts/providerRuntime";
import {
  EMPTY_SESSION_STATS_TOTALS,
  type SessionStatsAgentTime,
  type SessionStatsToolCategory,
  type SessionStatsTotals,
} from "@t3tools/contracts/sessionStats";

export interface WindowItem {
  readonly type: string;
  readonly startedAt: number | null;
  readonly completedAt: number | null;
  readonly remoteChild: boolean;
}

export interface WindowProviderTurn {
  readonly driver: string;
  readonly usage: TurnTokenUsage | undefined;
}

export interface WindowSpan {
  readonly startedAt: number;
  readonly completedAt: number;
}

export interface WindowInput {
  readonly span: WindowSpan;
  readonly items: ReadonlyArray<WindowItem>;
  readonly waits: ReadonlyArray<WindowSpan>;
  readonly providerTurns: ReadonlyArray<WindowProviderTurn>;
}

const TOOL_CATEGORY: Readonly<Record<string, SessionStatsToolCategory>> = {
  command_execution: "command",
  file_change: "fileChange",
  file_search: "search",
  web_search: "web",
  dynamic_tool: "mcp",
  subagent: "subagent",
};

type TimedCategory = Exclude<keyof SessionStatsAgentTime, "otherMs"> | "waitingMs";

// When spans overlap, the higher one owns the time, so the categories add up to the window.
const PRIORITY: ReadonlyArray<TimedCategory> = ["waitingMs", "toolMs", "outputMs", "reasoningMs"];

function timedCategory(type: string): TimedCategory | undefined {
  if (type in TOOL_CATEGORY) return "toolMs";
  if (type === "assistant_message") return "outputMs";
  if (type === "reasoning") return "reasoningMs";
  return undefined;
}

/** Time waiting on the user is left out of every category. */
function agentTime(input: WindowInput): SessionStatsAgentTime {
  const { startedAt: start, completedAt: end } = input.span;
  const edges: Array<{ at: number; category: TimedCategory; delta: 1 | -1 }> = [];
  const addSpan = (category: TimedCategory, from: number, to: number) => {
    const clippedFrom = Math.max(from, start);
    const clippedTo = Math.min(to, end);
    if (clippedTo <= clippedFrom) return;
    edges.push({ at: clippedFrom, category, delta: 1 }, { at: clippedTo, category, delta: -1 });
  };
  for (const item of input.items) {
    const category = timedCategory(item.type);
    if (category === undefined || item.startedAt === null) continue;
    addSpan(category, item.startedAt, item.completedAt ?? end);
  }
  for (const wait of input.waits) addSpan("waitingMs", wait.startedAt, wait.completedAt);
  edges.sort((a, b) => a.at - b.at);

  const open: Record<TimedCategory, number> = {
    waitingMs: 0,
    toolMs: 0,
    outputMs: 0,
    reasoningMs: 0,
  };
  const time = { ...EMPTY_SESSION_STATS_TOTALS.agentTime, waitingMs: 0 };
  let cursor = start;
  let covered = 0;
  for (const edge of edges) {
    const owner = PRIORITY.find((category) => open[category] > 0);
    if (owner !== undefined && edge.at > cursor) {
      time[owner] += edge.at - cursor;
      covered += edge.at - cursor;
    }
    cursor = Math.max(cursor, edge.at);
    open[edge.category] += edge.delta;
  }
  const { reasoningMs, outputMs, toolMs } = time;
  return { reasoningMs, outputMs, toolMs, otherMs: Math.max(0, end - start - covered) };
}

/** Sorted, non-overlapping spans that cover the same time as `spans`. */
function mergeSpans(spans: ReadonlyArray<WindowSpan>): ReadonlyArray<WindowSpan> {
  const sorted = spans
    .filter((span) => span.completedAt > span.startedAt)
    .sort((a, b) => a.startedAt - b.startedAt);
  const merged: Array<WindowSpan> = [];
  for (const span of sorted) {
    const last = merged.at(-1);
    if (last !== undefined && span.startedAt <= last.completedAt) {
      merged[merged.length - 1] = {
        startedAt: last.startedAt,
        completedAt: Math.max(last.completedAt, span.completedAt),
      };
    } else {
      merged.push(span);
    }
  }
  return merged;
}

/** Time covered by `spans`, counting overlaps once. */
export function spansMs(spans: ReadonlyArray<WindowSpan>): number {
  return mergeSpans(spans).reduce((sum, span) => sum + span.completedAt - span.startedAt, 0);
}

function subtractSpans(span: WindowSpan, cuts: ReadonlyArray<WindowSpan>): Array<WindowSpan> {
  const kept: Array<WindowSpan> = [];
  let cursor = span.startedAt;
  for (const cut of mergeSpans(cuts)) {
    if (cut.startedAt >= span.completedAt) break;
    if (cut.startedAt > cursor) kept.push({ startedAt: cursor, completedAt: cut.startedAt });
    cursor = Math.max(cursor, cut.completedAt);
  }
  if (cursor < span.completedAt) kept.push({ startedAt: cursor, completedAt: span.completedAt });
  return kept;
}

/**
 * When the window kept its session busy: its span less waits on the user, plus tasks delegated to
 * another environment, which have no local thread and can outlast the window.
 */
export function windowBusy(input: WindowInput): ReadonlyArray<WindowSpan> {
  return mergeSpans([
    ...subtractSpans(input.span, input.waits),
    ...input.items.flatMap((item) =>
      item.remoteChild && item.startedAt !== null
        ? [{ startedAt: item.startedAt, completedAt: item.completedAt ?? input.span.completedAt }]
        : [],
    ),
  ]);
}

/** One finished window's totals; across windows, wall time is the union of their `windowBusy`. */
export function windowTotals(
  input: WindowInput,
  busy: ReadonlyArray<WindowSpan> = windowBusy(input),
): SessionStatsTotals {
  const toolCalls = { ...EMPTY_SESSION_STATS_TOTALS.toolCalls };
  let remoteDelegations = 0;
  for (const item of input.items) {
    const category = TOOL_CATEGORY[item.type];
    if (category === undefined) continue;
    toolCalls[category] += 1;
    if (item.remoteChild) remoteDelegations += 1;
  }

  const tokens = { ...EMPTY_SESSION_STATS_TOTALS.tokens };
  const unreported = new Set<string>();
  const reportedDrivers = new Set<string>();
  let reported = 0;
  for (const { driver, usage } of input.providerTurns) {
    if (usage?.inputTokens === undefined && usage?.outputTokens === undefined) {
      unreported.add(driver);
      continue;
    }
    reported += 1;
    reportedDrivers.add(driver);
    const input = usage.inputTokens ?? 0;
    const cacheRead = usage.cachedInputTokens ?? 0;
    const cacheWrite = usage.cacheCreationTokens ?? 0;
    tokens.uncachedInputTokens += Math.max(0, input - cacheRead - cacheWrite);
    tokens.cacheReadTokens += cacheRead;
    tokens.cacheWriteTokens += cacheWrite;
    tokens.outputTokens += usage.outputTokens ?? 0;
    tokens.reasoningTokens += usage.reasoningTokens ?? 0;
    tokens.otherInputTokens += usage.otherUsage?.inputTokens ?? 0;
    tokens.otherOutputTokens += usage.otherUsage?.outputTokens ?? 0;
  }

  return {
    wallMs: spansMs(busy),
    agentTime: agentTime(input),
    tokens,
    turns: { total: input.providerTurns.length, reported },
    toolCalls,
    unreportedProviders: [...unreported].filter((driver) => !reportedDrivers.has(driver)).sort(),
    reportedProviders: [...reportedDrivers].sort(),
    remoteDelegations,
  };
}
