import { describe, expect, it } from "vitest";

import { isSkippableStreamDelta } from "./skip-stream-delta";

describe("isSkippableStreamDelta", () => {
  it("skips top-level data.type deltas", () => {
    expect(
      isSkippableStreamDelta({ type: "agent.stream", data: { type: "reasoning-delta" } }),
    ).toBe(true);
    expect(isSkippableStreamDelta({ type: "agent.stream", data: { type: "text-delta" } })).toBe(
      true,
    );
    expect(
      isSkippableStreamDelta({ type: "agent.stream", data: { type: "tool-call-delta" } }),
    ).toBe(true);
  });

  it("skips nested tool-output deltas from subagents", () => {
    expect(
      isSkippableStreamDelta({
        type: "agent.stream",
        data: {
          type: "tool-output",
          payload: { output: { type: "reasoning-delta", payload: { text: "…" } } },
        },
      }),
    ).toBe(true);
  });

  it("keeps tool calls, results, and step boundaries", () => {
    for (const type of [
      "tool-call",
      "tool-result",
      "step-start",
      "step-finish",
      "reasoning-start",
    ]) {
      expect(isSkippableStreamDelta({ type: "agent.stream", data: { type } })).toBe(false);
    }

    expect(
      isSkippableStreamDelta({
        type: "agent.stream",
        data: {
          type: "tool-output",
          payload: { output: { type: "tool-call", payload: { toolName: "webFetch" } } },
        },
      }),
    ).toBe(false);

    expect(
      isSkippableStreamDelta({
        type: "agent.stream",
        data: {
          type: "tool-output",
          payload: { output: { type: "step-finish", payload: {} } },
        },
      }),
    ).toBe(false);
  });

  it("rejects non-objects", () => {
    expect(isSkippableStreamDelta(null)).toBe(false);
    expect(isSkippableStreamDelta("reasoning-delta")).toBe(false);
  });
});

describe("replay filter (persist vs local)", () => {
  it("records only non-deltas as persisted; deltas stay local-only", () => {
    const persisted: unknown[] = [];
    const localOnly: unknown[] = [];

    const events = [
      { type: "agent.stream", data: { type: "step-start" } },
      { type: "agent.stream", data: { type: "reasoning-delta", payload: { text: "a" } } },
      {
        type: "agent.stream",
        data: {
          type: "tool-output",
          payload: { output: { type: "reasoning-delta" } },
        },
      },
      {
        type: "agent.stream",
        data: {
          type: "tool-output",
          payload: { output: { type: "tool-result" } },
        },
      },
      { type: "agent.stream", data: { type: "text-delta", payload: { text: "hi" } } },
    ];

    for (const event of events) {
      if (isSkippableStreamDelta(event)) {
        localOnly.push(event);
        continue;
      }

      persisted.push(event);
    }

    expect(persisted).toEqual([
      { type: "agent.stream", data: { type: "step-start" } },
      {
        type: "agent.stream",
        data: {
          type: "tool-output",
          payload: { output: { type: "tool-result" } },
        },
      },
    ]);
    expect(localOnly).toHaveLength(3);
  });
});
