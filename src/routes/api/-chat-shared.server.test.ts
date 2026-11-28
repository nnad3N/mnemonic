import { describe, expect, it } from "vitest";

import { closeOpenWorkTimings } from "./-chat-shared.server";

describe("closeOpenWorkTimings", () => {
  it("returns the same array when every stretch already ended", () => {
    const workTimings = [
      { startedAt: "2026-01-01T00:00:00.000Z", endedAt: "2026-01-01T00:01:00.000Z" },
    ];

    expect(closeOpenWorkTimings(workTimings, "2026-01-01T00:02:00.000Z")).toBe(workTimings);
  });

  it("closes open stretches with the given endedAt", () => {
    const workTimings = [
      { startedAt: "2026-01-01T00:00:00.000Z", endedAt: "2026-01-01T00:01:00.000Z" },
      { startedAt: "2026-01-01T00:02:00.000Z" },
    ];

    expect(closeOpenWorkTimings(workTimings, "2026-01-01T00:05:00.000Z")).toEqual([
      { startedAt: "2026-01-01T00:00:00.000Z", endedAt: "2026-01-01T00:01:00.000Z" },
      { startedAt: "2026-01-01T00:02:00.000Z", endedAt: "2026-01-01T00:05:00.000Z" },
    ]);
  });
});
