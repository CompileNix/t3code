import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Kept out of the migration ledger: a fork-branch ledger id would collide with a later upstream
 * one. Rows derive from thread history and recompute when `source_key` changes, so a schema
 * change can alter or rebuild the table here instead of migrating it.
 */
export const ensureSessionStatsSchema = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // One row per finished turn window; SessionStatsService recomputes a row when its source_key
  // changes and fills in rows for existing threads at startup.
  yield* sql`
    CREATE TABLE IF NOT EXISTS orchestration_v2_session_stats_windows (
      window_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      top_level INTEGER NOT NULL,
      completed_at TEXT NOT NULL,
      source_key TEXT NOT NULL,
      stats_json TEXT NOT NULL,
      busy_json TEXT NOT NULL DEFAULT '[]'
    )
  `;
  // Tables from before busy spans; the bumped source keys recompute every row's spans.
  const columns = yield* sql<{ readonly name: string }>`
    PRAGMA table_info(orchestration_v2_session_stats_windows)
  `;
  if (!columns.some((column) => column.name === "busy_json")) {
    yield* sql`
      ALTER TABLE orchestration_v2_session_stats_windows
      ADD COLUMN busy_json TEXT NOT NULL DEFAULT '[]'
    `;
  }
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_session_stats_windows_thread_idx
    ON orchestration_v2_session_stats_windows(thread_id)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_session_stats_windows_completed_idx
    ON orchestration_v2_session_stats_windows(completed_at)
  `;
});
