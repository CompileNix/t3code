import { describe, expect, it } from "vite-plus/test";

import {
  formatDayAwareTimestamp,
  formatTimeOfDay,
  formatUpcomingTimestamp,
  parseTimeOfDay,
} from "./timestampFormat";

describe("timestamps in an explicit time zone", () => {
  // 23:00 UTC on July 1 is 7 PM on July 1 in New York, whatever the host zone.
  const now = Date.parse("2026-07-01T23:00:00.000Z");
  const zone = "America/New_York";

  it("picks relative days from the calendar in that zone", () => {
    expect(formatUpcomingTimestamp("2026-07-02T00:30:00.000Z", "12-hour", now, zone)).not.toMatch(
      /tomorrow/,
    );
    expect(formatUpcomingTimestamp("2026-07-02T05:30:00.000Z", "12-hour", now, zone)).toMatch(
      /^tomorrow at /,
    );
    expect(formatDayAwareTimestamp("2026-07-01T03:30:00.000Z", "12-hour", now, zone)).toMatch(
      /^yesterday at /,
    );
  });
});

describe("time of day input", () => {
  it.each([
    ["21:30", "21:30"],
    ["9:30 pm", "21:30"],
    ["9:30 P.M.", "21:30"],
    ["9p", "21:00"],
    ["12 am", "00:00"],
    ["12:15 PM", "12:15"],
    ["930", "09:30"],
    ["0", "00:00"],
    ["7.05", "07:05"],
    ["21 h 30", "21:30"],
    ["24:00", null],
    ["13 pm", null],
    ["9:60", null],
    ["12345", null],
    ["noon", null],
    ["", null],
  ])("reads %j as %j", (text, expected) => {
    expect(parseTimeOfDay(text)).toBe(expected);
  });

  it("formats in the chosen clock and reads its own output back", () => {
    expect(formatTimeOfDay("21:05", "24-hour")).toMatch(/^21.05$/);
    expect(formatTimeOfDay("21:05", "12-hour")).toMatch(/9.05/);
    for (const format of ["12-hour", "24-hour", "locale"] as const) {
      for (const value of ["00:00", "09:30", "12:00", "21:05"]) {
        expect(parseTimeOfDay(formatTimeOfDay(value, format))).toBe(value);
      }
    }
  });
});
